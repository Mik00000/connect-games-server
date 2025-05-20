// src/index.ts
import express from "express";
import http from "http";
import { Server, Socket } from "socket.io";
import cors from "cors";

// --- Interfaces ---
interface GameState {
  field: number[][];
  currentPlayer: number | null;
  winner: number | null;
  lastChecker: { row: number; col: number } | null;
  isNewGame: boolean;
  showCoinToss: boolean;
}

interface GameRoom {
  players: string[];
  admin: string | null; // Додано поле admin
  maxPlayers: number;
  state: any; // Тепер стан гри може бути будь-яким
  deletionTimeoutId?: NodeJS.Timeout;
}

// --- Express App Setup ---
const app = express();
app.use(cors({ origin: "*" }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

// --- Game Data Storage ---
const games = new Map<string, GameRoom>();

// --- Helper Functions ---
const createInitialGameState = (): GameState => ({
  field: Array.from({ length: 6 }, () => Array(7).fill(0)),
  currentPlayer: null,
  winner: null,
  lastChecker: null,
  isNewGame: true,
  showCoinToss: true,
});

const getRoomId = (gameType: string, gameId: string): string =>
  `${gameType}_${gameId}`;

// --- Socket.IO Connection Handling ---
io.on("connection", (socket: Socket) => {
  console.log(`User connected: ${socket.id}`);

  const sendError = (to: Socket, msg: string) => to.emit("error", msg);

  // --- Room Creation ---
  socket.on(
    "createRoom",
    ({
      gameType,
      gameId,
      maxPlayers,
      initialState, // Тепер приймаємо initialState
    }: {
      gameType: string;
      gameId: string;
      maxPlayers: number;
      initialState: any;
    }) => {
      const roomId = getRoomId(gameType, gameId);

      if (games.has(roomId)) {
        return sendError(socket, "Room already exists");
      }

      // Ініціалізуємо room.admin при створенні кімнати
      const room: GameRoom = {
        players: [socket.id],
        admin: socket.id, // Творець кімнати стає адміном
        maxPlayers,
        state: initialState || null, // Використовуємо переданий initialState
      };

      games.set(roomId, room);
      socket.join(roomId);
      socket.emit("gameState", room.state);
      console.log(`Room created: ${roomId} with admin ${socket.id}`);
    }
  );

  // --- Get Room Information ---
  socket.on(
    "getRoomInfo",
    (
      { gameType, gameId }: { gameType: string; gameId: string },
      callback: (data: any) => void
    ) => {
      const roomId = getRoomId(gameType, gameId);
      const room = games.get(roomId);
      callback({
        exists: !!room,
        players: room?.players || [],
        maxPlayers: room?.maxPlayers || 0,
        state: room?.state || null,
        admin: room?.admin || null, // Додано admin до інформації про кімнату
      });
    }
  );

  // --- Delete Room ---
  socket.on("deleteRoom", ({ gameType, gameId }) => {
    const roomId = getRoomId(gameType, gameId);
    if (games.has(roomId)) {
      io.to(roomId).emit("roomDeleted");
      games.delete(roomId);
      console.log(`Room ${roomId} force deleted`);
    }
  });

  // --- Join Room ---
  socket.on("joinRoom", ({ gameType, gameId }) => {
    const roomId = getRoomId(gameType, gameId);
    const room = games.get(roomId);

    if (!room) return sendError(socket, "Room does not exist");
    if (room.players.length >= room.maxPlayers)
      return sendError(socket, "Room is full");

    // Скасовуємо таймер видалення якщо він був
    if (room.deletionTimeoutId) {
      clearTimeout(room.deletionTimeoutId);
      delete room.deletionTimeoutId;
    }

    // Якщо кімната була пуста, перший підключений стає адміном
    if (room.players.length === 0) {
      room.admin = socket.id;
    }

    room.players.push(socket.id);
    socket.join(roomId);

    socket.emit("gameState", room.state);
    io.to(roomId).emit("roomUpdate", {
      players: room.players,
      admin: room.admin, // Включено admin в оновлення кімнати
      state: room.state,
    });

    if (room.players.length === 1 && room.admin === socket.id) {
      io.to(roomId).emit("adminChanged", room.admin);
    }
  });

  // --- Handle User Leaving Room ---
  const handleLeaveRoom = (socket: Socket, roomId: string) => {
    const room = games.get(roomId);
    if (!room) return;

    // Видаляємо гравця
    room.players = room.players.filter((id) => id !== socket.id);

    // Якщо адмін вийшов - призначаємо нового адміна
    if (room.admin === socket.id && room.players.length > 0) {
      room.admin = room.players[0]; // Перший гравець у списку стає новим адміном
      io.to(roomId).emit("adminChanged", room.admin); // Повідомляємо клієнтам про зміну адміна
    } else if (room.players.length === 0) {
      room.admin = null; // Якщо гравців немає, адмін стає null
    }

    socket.leave(roomId);
    io.to(roomId).emit("roomUpdate", {
      players: room.players,
      admin: room.admin, // Включено admin в оновлення кімнати
    });

    if (room.players.length === 0) {
      // Встановлюємо таймер на 10 хвилин перед видаленням
      room.deletionTimeoutId = setTimeout(() => {
        games.delete(roomId);
        console.log(`Room ${roomId} deleted after inactivity`);
      }, 10 * 60 * 1000); // 10 хвилин
    }
  };

  socket.on("leaveRoom", ({ gameType, gameId }) => {
    const roomId = getRoomId(gameType, gameId);
    handleLeaveRoom(socket, roomId);
  });

  // --- Update Game State ---
  socket.on(
    "updateGame",
    ({
      gameType,
      gameId,
      newState,
    }: {
      gameType: string;
      gameId: string;
      newState: GameState;
    }) => {
      const roomId = getRoomId(gameType, gameId);
      const room = games.get(roomId);

      if (room) {
        room.state = newState;
        io.to(roomId).emit("gameState", newState);
      }
    }
  );

  // --- Disconnection Handling ---
  socket.on("disconnect", () => {
    games.forEach((room, roomId) => {
      if (room.players.includes(socket.id)) {
        handleLeaveRoom(socket, roomId);
      }
    });
    console.log(`User disconnected: ${socket.id}`);
  });
});

// --- Server Startup ---
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));