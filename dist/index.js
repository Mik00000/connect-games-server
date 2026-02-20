import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import { RoomManager } from "./managers/RoomManager.js";
import { ChatManager } from "./managers/ChatManager.js";
import { createEventRateLimiter } from "./middleware/rateLimiter.js";
import { SessionManager } from "./utils/sessionManager.js";
const app = express();
// Middleware
app.use(cors({
    origin: process.env.NODE_ENV === "production"
        ? ["https://yourdomain.com"]
        : ["http://localhost:3000"],
    credentials: true,
}));
app.use(express.json({ limit: "1mb" }));
// Health check endpoint
app.get("/health", (req, res) => {
    res.json({
        status: "ok",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
    });
});
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: process.env.NODE_ENV === "production"
            ? ["https://yourdomain.com"]
            : ["http://localhost:3000"],
        methods: ["GET", "POST"],
        credentials: true,
    },
    transports: ["websocket", "polling"],
    pingTimeout: 60000,
    pingInterval: 25000,
});
// Initialize managers
const roomManager = new RoomManager(io);
const chatManager = new ChatManager(io, (roomId) => roomManager.getRoomById(roomId), (socketId) => roomManager.getPlayerRoom(socketId));
// Rate limiters
const generalLimiter = createEventRateLimiter("general");
const chatLimiter = createEventRateLimiter("chat");
const gameLimiter = createEventRateLimiter("gameMove");
const roomLimiter = createEventRateLimiter("roomOperations");
const playerDataLimiter = createEventRateLimiter("playerData");
// Socket connection handling
io.on("connection", (socket) => {
    console.log(`🔌 User connected: ${socket.id} from ${socket.handshake.address}`);
    // Room management events
    socket.on("createRoom", async (data, callback) => {
        if (!(await roomLimiter(socket))) {
            if (typeof callback === "function") {
                callback({
                    success: false,
                    error: { code: "RATE_LIMITED", message: "Too many requests" },
                });
            }
            return;
        }
        const result = await roomManager.createRoom(socket, data);
        callback(result);
    });
    socket.on("joinRoom", async (data, callback) => {
        if (!(await roomLimiter(socket))) {
            if (typeof callback === "function") {
                callback({
                    success: false,
                    error: { code: "RATE_LIMITED", message: "Too many requests" },
                });
            }
            return;
        }
        const result = await roomManager.joinRoom(socket, data);
        callback(result);
    });
    socket.on("rejoinRoom", async (data, callback) => {
        if (!(await roomLimiter(socket))) {
            if (typeof callback === "function") {
                callback({
                    success: false,
                    error: { code: "RATE_LIMITED", message: "Too many requests" },
                });
            }
            return;
        }
        const result = await roomManager.rejoinRoom(socket, data);
        callback(result);
    });
    socket.on("leaveRoom", async (callback) => {
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.leaveRoom(socket);
        callback(result);
    });
    // Game state events (NEW ARCHITECTURE)
    // ВАЖЛИВО: Замість updateGameState (клієнт надсилає стейт),
    // ми слухаємо makeMove (клієнт надсилає дію)
    // Тобі потрібно буде змінити ClientToServerEvents у типах, додавши makeMove
    socket.on("startGame", async (data, callback) => {
        // Handle optional callback if data is the callback (backward compatibility or odd socket.io behavior if no args sent)
        if (typeof data === "function") {
            callback = data;
            data = null;
        }
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.startGame(socket, data);
        callback(result);
    });
    socket.on("makeMove", async (moveData, callback) => {
        if (!(await gameLimiter(socket)))
            return;
        // Якщо callback не передано, створюємо заглушку
        const cb = callback || (() => { });
        const result = await roomManager.makeMove(socket, moveData);
        cb(result);
    });
    socket.on("undoMove", async (callback) => {
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.undoMove(socket);
        callback(result);
    });
    socket.on("redoMove", async (callback) => {
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.redoMove(socket);
        callback(result);
    });
    socket.on("sendVote", async (data, callback) => {
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.handleVote(socket, data.type);
        callback(result);
    });
    // Chat events
    socket.on("sendChatMessage", async (data, callback) => {
        if (!(await chatLimiter(socket)))
            return;
        const result = await chatManager.sendMessage(socket, data.text);
        callback(result);
    });
    // Settings & Permissions
    socket.on("updateRolePermissions", async (data, callback) => {
        if (!(await generalLimiter(socket)))
            return;
        const result = await roomManager.updateRolePermissions(socket, data.role, data.permissions);
        callback(result);
    });
    socket.on("updatePlayerData", async (data, callback) => {
        if (!(await playerDataLimiter(socket)))
            return;
        const result = await roomManager.updatePlayerData(socket, data.gameData);
        callback(result);
    });
    // Disconnect handling
    socket.on("disconnect", (reason) => {
        console.log(`🔌 User disconnected: ${socket.id}. Reason: ${reason}`);
        // Graceful disconnect (set offline, don't remove immediately)
        roomManager.handleDisconnect(socket);
    });
    socket.on("checkActiveSession", async (data, callback) => {
        // No rate limit logic needed for this simple check, or lightweight one
        const result = await roomManager.checkActiveSession(socket, data.userId);
        callback(result);
    });
    socket.on("error", (error) => {
        console.error(`Socket error for ${socket.id}:`, error);
    });
});
// Enhanced monitoring and stats
setInterval(() => {
    const roomStats = roomManager.getRoomStats();
    const sessionStats = SessionManager.getSessionStats();
    const memUsage = process.memoryUsage();
    console.log("📊 Server Stats:", {
        ...roomStats,
        ...sessionStats,
        connections: io.sockets.sockets.size,
        memory: {
            rss: Math.round(memUsage.rss / 1024 / 1024) + "MB",
            heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024) + "MB",
        },
    });
}, 60000); // Every minute
// Graceful shutdown
const shutdown = () => {
    console.log("🛑 Shutting down gracefully");
    roomManager.destroy();
    server.close(() => {
        console.log("✅ Server closed");
        process.exit(0);
    });
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || "development"}`);
});
