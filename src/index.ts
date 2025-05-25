// src/index.ts
import express from "express";
import http from "http";
import { Server, Socket } from "socket.io";
import cors from "cors";

// --- Interfaces ---
// GameState тепер повністю визначається клієнтом при створенні кімнати
// interface GameState {
//   field: number[][];
//   currentPlayer: number | null;
//   winner: number | null;
//   lastChecker: { row: number; col: number } | null;
//   isNewGame: boolean;
//   showCoinToss: boolean;
// }

interface GameRoom {
  players: string[];
  admin: string | null;
  maxPlayers: number;
  state: any; // Стан гри визначається грою
  gameType: string; // Додамо тип гри для можливості специфічної логіки в майбутньому
  deletionTimeoutId?: NodeJS.Timeout;
}

// --- Express App Setup ---
const app = express();
app.use(cors({ origin: "*" })); // УВАГА: Для продакшену варто вказати конкретні домени

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*", // УВАГА: Для продакшену варто вказати конкретні домени
    methods: ["GET", "POST"],
  },
});

// --- Game Data Storage ---
const games = new Map<string, GameRoom>();

// --- Helper Functions ---
// createInitialGameState більше не потрібен в такому вигляді,
// оскільки initialState надсилається клієнтом.
// Можна залишити для логіки за замовчуванням, якщо initialState не надано.
// const createDefaultInitialState = (gameType: string): any => {
//   // Тут можна мати логіку для різних gameType, якщо initialState не прийшов
//   console.warn(`Initial state not provided for ${gameType}, using default empty object.`);
//   return {};
// };

const getRoomId = (gameType: string, gameId: string): string =>
  `${gameType}_${gameId}`;

// --- Socket.IO Connection Handling ---
io.on("connection", (socket: Socket) => {
  console.log(`User connected: ${socket.id}`);

  const sendError = (to: Socket | string, msg: string) => {
    // Якщо to - це socket, надсилаємо йому, інакше в кімнату
    if (typeof to === 'object' && 'emit' in to) {
      to.emit("error", msg);
    } else {
      io.to(to).emit("error", msg);
    }
  }


  // --- Room Creation ---
  socket.on(
    "createRoom",
    ({
      gameType,
      gameId,
      maxPlayers,
      initialState,
    }: {
      gameType: string;
      gameId: string;
      maxPlayers: number;
      initialState: any; // Клієнт надсилає початковий стан
    }) => {
      const roomId = getRoomId(gameType, gameId);

      if (!gameType || !gameId) {
        return sendError(socket, "Game type and Game ID are required.");
      }
      if (maxPlayers <= 0) {
        return sendError(socket, "Max players must be a positive number.");
      }
      if (!initialState) {
        // Можна або повернути помилку, або створити стан за замовчуванням
        return sendError(socket, "Initial game state is required.");
        // initialState = createDefaultInitialState(gameType);
      }

      if (games.has(roomId)) {
        return sendError(socket, "Room already exists");
      }

      const room: GameRoom = {
        players: [socket.id],
        admin: socket.id, // Творець кімнати стає адміном
        maxPlayers,
        state: initialState, // Використовуємо переданий initialState
        gameType,
      };

      games.set(roomId, room);
      socket.join(roomId);
      // Надсилаємо повну інформацію про кімнату, включаючи адміна та гравців
      io.to(roomId).emit("roomUpdate", {
        players: room.players,
        admin: room.admin,
        maxPlayers: room.maxPlayers,
        state: room.state,
        gameType: room.gameType,
      });
      // Окремо можна надіслати gameState, якщо клієнт це очікує
      // socket.emit("gameState", room.state);
      console.log(`Room created: ${roomId} by admin ${socket.id} with state:`, initialState);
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
      if (typeof callback !== 'function') {
        return console.error("getRoomInfo: callback is not a function");
      }
      callback({
        exists: !!room,
        players: room?.players || [],
        maxPlayers: room?.maxPlayers || 0,
        state: room?.state || null,
        admin: room?.admin || null,
        gameType: room?.gameType || null,
      });
    }
  );

  // --- Delete Room ---
  socket.on("deleteRoom", ({ gameType, gameId }: { gameType: string; gameId: string }) => {
    const roomId = getRoomId(gameType, gameId);
    const room = games.get(roomId);

    if (!room) {
      return sendError(socket, "Room does not exist.");
    }
    // **ВАЖЛИВО: Перевірка прав адміна**
    if (room.admin !== socket.id) {
      return sendError(socket, "Only the admin can delete the room.");
    }

    io.to(roomId).emit("roomDeleted", "Room was deleted by the admin.");
    // Потрібно змусити всіх гравців покинути кімнату перед видаленням
    room.players.forEach(playerId => {
        const playerSocket = io.sockets.sockets.get(playerId);
        if(playerSocket) {
            playerSocket.leave(roomId);
        }
    });

    if (room.deletionTimeoutId) {
        clearTimeout(room.deletionTimeoutId);
    }
    games.delete(roomId);
    console.log(`Room ${roomId} deleted by admin ${socket.id}`);
  });

  // --- Join Room ---
  socket.on("joinRoom", ({ gameType, gameId }: { gameType: string; gameId: string }) => {
    const roomId = getRoomId(gameType, gameId);
    const room = games.get(roomId);

    if (!room) return sendError(socket, "Room does not exist");
    if (room.players.includes(socket.id)) {
      // Якщо гравець вже в кімнаті, просто надсилаємо йому актуальний стан
      socket.join(roomId); // Переконуємось, що він в кімнаті socket.io
      socket.emit("roomUpdate", {
        players: room.players,
        admin: room.admin,
        maxPlayers: room.maxPlayers,
        state: room.state,
        gameType: room.gameType,
      });
      return;
    }
    if (room.players.length >= room.maxPlayers) {
      return sendError(socket, "Room is full");
    }

    if (room.deletionTimeoutId) {
      clearTimeout(room.deletionTimeoutId);
      delete room.deletionTimeoutId;
      console.log(`Deletion timer for room ${roomId} cleared due to new player joining.`);
    }

    // Якщо кімната була пуста і хтось підключається, цей "хтось" НЕ стає адміном, адмін вже був призначений при створенні.
    // Адмін може змінитися тільки якщо поточний адмін вийде.
    if (room.players.length === 0 && !room.admin) {
      room.admin = socket.id;
    }

    room.players.push(socket.id);
    socket.join(roomId);

    // Надсилаємо оновлену інформацію всім у кімнаті
    io.to(roomId).emit("roomUpdate", {
      players: room.players,
      admin: room.admin,
      maxPlayers: room.maxPlayers,
      state: room.state, // Надсилаємо стан, оскільки новий гравець його ще не має
      gameType: room.gameType,
    });
    console.log(`Player ${socket.id} joined room ${roomId}. Players: ${room.players.length}/${room.maxPlayers}`);
  });

  // --- Handle User Leaving Room ---
  const handleLeaveRoom = (leavingSocket: Socket, roomId: string) => {
    const room = games.get(roomId);
    if (!room) return;

    const initialPlayerCount = room.players.length;
    room.players = room.players.filter((id) => id !== leavingSocket.id);

    // Якщо гравець дійсно покинув кімнату (був у списку)
    if (initialPlayerCount > room.players.length) {
        console.log(`Player ${leavingSocket.id} left room ${roomId}.`);
        leavingSocket.leave(roomId);

        if (room.players.length === 0) {
          console.log(`Room ${roomId} is now empty. Setting deletion timer.`);
          if (room.deletionTimeoutId) clearTimeout(room.deletionTimeoutId); // Очистити попередній таймер, якщо є
          room.deletionTimeoutId = setTimeout(() => {
              if (games.has(roomId) && games.get(roomId)?.players.length === 0) {
                  io.to(roomId).emit("roomDeleted", "Room was deleted due to inactivity.");
                  games.delete(roomId);
                  console.log(`Room ${roomId} automatically deleted after inactivity.`);
              }
          }, 10 * 60 * 1000); // 10 хвилин
          room.admin = null; // Немає гравців - немає адміна
        } else if (room.admin === leavingSocket.id) {
          // Адмін вийшов, призначаємо нового адміна (першого гравця у списку)
          room.admin = room.players[0];
          console.log(`Admin ${leavingSocket.id} left. New admin for room ${roomId} is ${room.admin}.`);
          io.to(roomId).emit("adminChanged", room.admin); // Можна також включити в roomUpdate
        }

        // Оновлюємо інформацію для решти гравців
        io.to(roomId).emit("roomUpdate", {
          players: room.players,
          admin: room.admin,
          maxPlayers: room.maxPlayers, // Передаємо maxPlayers
          state: room.state, // Передаємо state
          gameType: room.gameType, // Передаємо gameType
        });
    }
  };

  socket.on("leaveRoom", ({ gameType, gameId }: { gameType: string; gameId: string }) => {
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
      // Можна додати поле action, щоб сервер міг валідувати конкретну дію
      // action,
    }: {
      gameType: string;
      gameId: string;
      newState: any; // Стан гри може бути будь-яким
      // action?: string;
    }) => {
      const roomId = getRoomId(gameType, gameId);
      const room = games.get(roomId);

      if (!room) {
        return sendError(socket, "Room not found.");
      }

      // **ВАЖЛИВО: Приклад базової перевірки прав на оновлення гри**
      // Тут має бути логіка, специфічна для гри. Наприклад, чи це хід поточного гравця?
      // Чи це дія, яку може виконати лише адмін?
      // Для універсальності, поки що можна перевірити, чи гравець взагалі є в кімнаті.
      // Або, якщо є `room.state.currentPlayerSocketId`, порівнювати з ним.
      if (!room.players.includes(socket.id)) {
        return sendError(socket, "You are not a player in this room.");
      }

      // Приклад: якщо в gameState є currentPlayerId, і він не співпадає з socket.id,
      // І socket.id не є адміном, тоді заборонити.
      // if (room.state && room.state.currentPlayerId && room.state.currentPlayerId !== socket.id && room.admin !== socket.id) {
      //   return sendError(socket, "It's not your turn or you don't have permission.");
      // }


      // Тут можна додати валідацію `newState` або `action`
      // Наприклад, перевірити, чи хід є валідним згідно правил гри.
      // Для універсального інструменту це складно, тому поки що пропускаємо глибоку валідацію.

      room.state = newState;
      // Надсилаємо оновлений стан всім у кімнаті.
      // Важливо: не просто `gameState`, а `roomUpdate` з повним станом кімнати,
      // щоб клієнти завжди мали актуальну інформацію про гравців, адміна та стан гри.
      io.to(roomId).emit("roomUpdate", {
        players: room.players,
        admin: room.admin,
        maxPlayers: room.maxPlayers,
        state: room.state,
        gameType: room.gameType,
      });
      // console.log(`Game state updated for room ${roomId} by ${socket.id}:`, newState);
    }
  );

  // --- Disconnection Handling ---
  socket.on("disconnect", (reason) => {
    console.log(`User disconnected: ${socket.id}, reason: ${reason}`);
    games.forEach((room, roomId) => {
      if (room.players.includes(socket.id)) {
        console.log(`User ${socket.id} was in room ${roomId}. Handling leave.`);
        handleLeaveRoom(socket, roomId);
      }
    });
  });
});

// --- Server Startup ---
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));