import express from "express";
import http from "http";
import { Server, Socket } from "socket.io";
import cors from "cors";

interface GameState {
  field: number[][];
  currentPlayer: number | null;
  winner: number | null;
  lastChecker: any;
  isNewGame: boolean;
  showCoinToss: boolean;
  // Додаткові дані, якщо потрібно
  [key: string]: any;
}

interface GameRoom {
  players: string[];
  maxPlayers: number;
  state: GameState;
}

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

// Створюємо базу ігор як Map (зручніше, ніж об'єкт)
const games = new Map<string, GameRoom>();

// Початковий стан гри (адаптуйте під свої потреби)
const createInitialGameState = (): GameState => ({
  field: Array.from({ length: 7 }, () => Array(7).fill(0)),
  currentPlayer: null,
  winner: null,
  lastChecker: null,
  isNewGame: true,
  showCoinToss: true,
});

// Функція для генерації унікального ідентифікатора кімнати
const getRoomId = (gameType: string, gameId: string): string =>
  `${gameType}-${gameId}`;

io.on("connection", (socket: Socket) => {
  console.log(`User connected: ${socket.id}`);

  // Обгортка для надсилання помилки
  const sendError = (msg: string) => socket.emit("errorMessage", msg);

  // --- Створення кімнати ---
  socket.on(
    "createRoom",
    (data: { gameType: string; gameId: string; maxPlayers: number }) => {
      const { gameType, gameId, maxPlayers } = data;
      const roomId = getRoomId(gameType, gameId);

      if (games.has(roomId)) {
        return sendError("Room already exists");
      }

      // Початковий вибір першого гравця (coin flip)
      const firstPlayer = Math.random() < 0.5 ? 1 : 2;
      const initialState = {
        ...createInitialGameState(),
        currentPlayer: firstPlayer,
        showCoinToss: false,
        isNewGame: false,
      };

      const room: GameRoom = {
        players: [socket.id],
        maxPlayers,
        state: initialState,
      };

      games.set(roomId, room);
      socket.join(roomId);
      socket.emit("gameState", room.state);
      console.log(`Room created: ${roomId} by ${socket.id}`);
    }
  );

  // --- Приєднання до кімнати ---
  socket.on(
    "joinRoom",
    (data: { gameType: string; gameId: string }) => {
      const { gameType, gameId } = data;
      const roomId = getRoomId(gameType, gameId);

      if (!games.has(roomId)) {
        return sendError("Room does not exist");
      }
      const room = games.get(roomId)!;
      if (room.players.length >= room.maxPlayers) {
        return sendError("Room is full");
      }

      room.players.push(socket.id);
      socket.join(roomId);
      socket.emit("gameState", room.state);
      io.to(roomId).emit("roomUpdate", { players: room.players });
      console.log(`User ${socket.id} joined room ${roomId}`);
    }
  );

  // --- Покидання кімнати ---
  const leaveRoomHandler = (data: { gameType: string; gameId: string }) => {
    const { gameType, gameId } = data;
    const roomId = getRoomId(gameType, gameId);
    if (!games.has(roomId)) {
      return sendError("Room does not exist");
    }
    const room = games.get(roomId)!;
    room.players = room.players.filter((id) => id !== socket.id);
    socket.leave(roomId);
    io.to(roomId).emit("roomUpdate", { players: room.players });
    console.log(`User ${socket.id} left room ${roomId}`);

    // Якщо кімната пуста, видаляємо її
    if (room.players.length === 0) {
      games.delete(roomId);
      console.log(`Room ${roomId} deleted (no players)`);
    }
  };

  socket.on("leaveRoom", leaveRoomHandler);

  // --- Оновлення стану гри ---
  socket.on(
    "updateGame",
    (data: { gameType: string; gameId: string; newState: GameState }) => {
      const { gameType, gameId, newState } = data;
      const roomId = getRoomId(gameType, gameId);
      if (!games.has(roomId)) {
        return sendError("Room does not exist");
      }
      const room = games.get(roomId)!;
      room.state = newState;
      io.to(roomId).emit("gameState", newState);
    }
  );

  // --- Отримання інформації про кімнату через callback ---
  socket.on(
    "getRoomInfo",
    (
      data: { gameType: string; gameId: string },
      callback: (info: any) => void
    ) => {
      const { gameType, gameId } = data;
      const roomId = getRoomId(gameType, gameId);
      if (games.has(roomId)) {
        const room = games.get(roomId)!;
        callback({
          exists: true,
          players: room.players,
          maxPlayers: room.maxPlayers,
          state: room.state,
        });
      } else {
        callback({ exists: false });
      }
    }
  );

  // --- Видалення кімнати ---
  socket.on(
    "deleteRoom",
    (data: { gameType: string; gameId: string }) => {
      const { gameType, gameId } = data;
      const roomId = getRoomId(gameType, gameId);
      if (games.has(roomId)) {
        io.to(roomId).emit("roomDeleted");
        games.delete(roomId);
        console.log(`Room ${roomId} deleted`);
      } else {
        sendError("Room does not exist");
      }
    }
  );

  // --- Обробка роз'єднання користувача ---
  socket.on("disconnect", () => {
    console.log(`User disconnected: ${socket.id}`);
    // Перебираємо всі кімнати, в яких користувач був присутній
    games.forEach((room, roomId) => {
      if (room.players.includes(socket.id)) {
        room.players = room.players.filter((id) => id !== socket.id);
        io.to(roomId).emit("roomUpdate", { players: room.players });
        if (room.players.length === 0) {
          games.delete(roomId);
          console.log(`Room ${roomId} deleted (no players)`);
        }
      }
    });
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
