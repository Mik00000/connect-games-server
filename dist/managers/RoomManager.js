import { SecurityManager } from "../utils/security.js";
import { validateCreateRoom, validateJoinRoom, } from "../utils/validation.js";
import { RoleManager } from "../utils/roleManager.js";
import { SessionManager } from "../utils/sessionManager.js";
import { GameRegistry } from "../games/GameRegistry.js";
export class RoomManager {
    constructor(io) {
        this.io = io;
        this.rooms = new Map();
        this.socketToPlayerId = new Map();
        this.cleanupInterval = setInterval(() => this.cleanupInactiveRooms(), 5 * 1000);
        this.sessionCleanupInterval = setInterval(() => {
            SessionManager.cleanupExpiredSessions(30 * 60 * 1000);
        }, 10 * 60 * 1000);
        this.timeoutInterval = setInterval(() => this.checkTimeouts(), 1000);
    }
    // --- Create Room ---
    async createRoom(socket, data) {
        try {
            validateCreateRoom(data);
            const existingPlayerId = this.socketToPlayerId.get(socket.id);
            if (existingPlayerId &&
                SessionManager.getPlayerRoom(existingPlayerId) &&
                !data.force) {
                return {
                    success: false,
                    error: {
                        code: "ALREADY_IN_ROOM",
                        message: "Leave current room first",
                        details: {
                            roomId: SessionManager.getPlayerRoom(existingPlayerId),
                            gameType: this.rooms.get(SessionManager.getPlayerRoom(existingPlayerId))?.gameType,
                        },
                    },
                };
            }
            let gameLogic;
            try {
                gameLogic = GameRegistry.getGameLogic(data.gameType);
            }
            catch (e) {
                return {
                    success: false,
                    error: {
                        code: "INVALID_GAME_TYPE",
                        message: "Game type not supported",
                    },
                };
            }
            const roomId = SecurityManager.generateRoomId();
            // Use provided userId or generate new
            const playerId = data.userId || SecurityManager.generatePlayerId();
            // If session exists for this ID, we might need to handle it (e.g. force leave old room)
            const existingRoomId = SessionManager.getPlayerRoom(playerId);
            if (existingRoomId) {
                if (!data.force) {
                    return {
                        success: false,
                        error: {
                            code: "ALREADY_IN_ROOM",
                            message: "You are already in another room",
                            details: {
                                roomId: existingRoomId,
                                gameType: this.rooms.get(existingRoomId)?.gameType,
                            },
                        },
                    };
                }
                // Force leave old room using central logic
                await this.handlePlayerRemoval(existingRoomId, playerId, "switch");
            }
            const now = Date.now();
            const playerSession = SessionManager.createSession(playerId, socket.id, SecurityManager.sanitizeUsername(data.username), "admin", roomId);
            const initialState = gameLogic.getInitialState(data.initialState, [
                { id: playerId, username: playerSession.username, isOnline: true },
            ]);
            const defaultSettings = {
                allowSpectators: true,
                allowChat: true,
                allowUndo: true,
                maxUndoSteps: 10,
                autoCleanup: true,
                cleanupTimeout: 30 * 60 * 1000,
                adminReturnTimeout: 5 * 60 * 1000,
                playerReturnTimeout: 45 * 1000, // 45 seconds timeout as requested
                emptyRoomTimeout: 5 * 60 * 1000,
                warningTimeout: 60 * 1000, // Попередження за 1 хвилину до видалення // Actually meaningless for 45s timeout but ok for empty room
                ...data.settings,
            };
            const room = {
                id: roomId,
                name: SecurityManager.sanitizeRoomName(data.name),
                gameType: data.gameType,
                players: new Map([[playerId, playerSession]]),
                spectators: new Map(),
                adminId: playerId,
                originalAdminId: playerId,
                maxPlayers: data.maxPlayers,
                maxSpectators: data.maxSpectators || 10,
                isPrivate: data.isPrivate || false,
                password: data.password
                    ? SecurityManager.hashPassword(data.password)
                    : undefined,
                state: initialState,
                stateHistory: [structuredClone(initialState)],
                redoStack: [],
                chatHistory: [],
                settings: defaultSettings,
                rolePermissions: data.rolePermissions
                    ? RoleManager.deserializeRolePermissions(data.rolePermissions)
                    : RoleManager.getDefaultRolePermissions(),
                createdAt: now,
                lastActivity: now,
                status: "waiting",
                activeVote: null,
            };
            this.rooms.set(roomId, room);
            this.socketToPlayerId.set(socket.id, playerId);
            await socket.join(roomId);
            this.addSystemMessage(room, `${playerSession.username} created the room`);
            const playerView = gameLogic.getPlayerView(room.state, playerId);
            socket.emit("roomJoined", {
                room: { ...this.serializeRoom(room), state: playerView },
                player: this.serializePlayer(playerSession),
            });
            return { success: true, data: { roomId, playerId } };
        }
        catch (error) {
            console.error("Error creating room:", error);
            return {
                success: false,
                error: {
                    code: "INTERNAL_ERROR",
                    message: error.message || "Failed to create room",
                },
            };
        }
    }
    // --- Join Room ---
    async joinRoom(socket, data) {
        try {
            validateJoinRoom(data);
            const playerId = data.userId || SecurityManager.generatePlayerId();
            const existingRoomId = SessionManager.getPlayerRoom(playerId);
            const targetRoomId = data.roomId;
            // 1. Якщо гравець вже в ІНШІЙ кімнаті
            // 1. Якщо гравець вже в ІНШІЙ кімнаті
            if (existingRoomId && existingRoomId !== targetRoomId) {
                if (!data.force) {
                    return {
                        success: false,
                        error: {
                            code: "ALREADY_IN_ROOM",
                            message: "You are already in another room",
                            details: {
                                roomId: existingRoomId,
                                gameType: this.rooms.get(existingRoomId)?.gameType,
                            },
                        },
                    };
                }
                // Force disconnect old socket to prevent race conditions
                const activeSession = SessionManager.getSession(playerId);
                if (activeSession &&
                    activeSession.socketId &&
                    activeSession.socketId !== socket.id) {
                    // If the player is reconnecting with a new socket but the old one is still considered "active",
                    // force disconnect the old one so it doesn't process any late events or ghost the session.
                    const oldSocket = this.io.sockets.sockets.get(activeSession.socketId);
                    if (oldSocket) {
                        console.log(`🔌 Force disconnecting old socket ${activeSession.socketId} for player ${playerId}`);
                        oldSocket.disconnect(true);
                    }
                }
                await this.handlePlayerRemoval(existingRoomId, playerId, "switch");
            }
            const room = this.rooms.get(targetRoomId);
            if (!room)
                return {
                    success: false,
                    error: { code: "ROOM_NOT_FOUND", message: "Room does not exist" },
                };
            if (room.isPrivate && room.password) {
                if (!data.password ||
                    !SecurityManager.verifyPassword(data.password, room.password)) {
                    return {
                        success: false,
                        error: { code: "INVALID_PASSWORD", message: "Invalid password" },
                    };
                }
            }
            // If re-joining the SAME room (refresh page), logic below handles it via Session Reuse or Update
            const username = SecurityManager.sanitizeUsername(data.username);
            // Check name collision only if it's a NEW player
            const isRejoining = room.players.has(playerId) || room.spectators.has(playerId);
            let finalUsername = username;
            if (!isRejoining) {
                let uniqueName = username;
                let suffixAttempt = 0;
                while (true) {
                    const isNameTaken = [
                        ...room.players.values(),
                        ...room.spectators.values(),
                    ].some((p) => p.username === uniqueName);
                    if (!isNameTaken)
                        break;
                    const suffix = Math.floor(1000 + Math.random() * 9000);
                    uniqueName = `Guest ${suffix}`;
                    suffixAttempt++;
                    if (suffixAttempt > 10)
                        break;
                }
                finalUsername = uniqueName;
            }
            let role = "player";
            // Adjust logic: If rejoining, keep role. If new, check limits.
            if (isRejoining) {
                role = room.players.has(playerId) ? "player" : "spectator";
            }
            else if (data.asSpectator || room.players.size >= room.maxPlayers) {
                if (!room.settings.allowSpectators)
                    return {
                        success: false,
                        error: { code: "SPECTATORS_NOT_ALLOWED", message: "Not allowed" },
                    };
                if (room.spectators.size >= room.maxSpectators)
                    return {
                        success: false,
                        error: { code: "ROOM_FULL", message: "Room full" },
                    };
                role = "spectator";
            }
            // Create or Update Session
            let playerSession = SessionManager.getSession(playerId);
            if (playerSession) {
                // Update existing session
                SessionManager.setPlayerOnline(playerId, socket.id);
                // Update username if changed
                if (playerSession.username !== username)
                    playerSession.username = username;
                // Check if we need to update socketId (reconnect optimization)
                if (playerSession.socketId !== socket.id) {
                    SessionManager.setPlayerOnline(playerId, socket.id);
                }
                // CRITICAL FIX: Update role for the new room!
                playerSession.role = role;
            }
            else {
                playerSession = SessionManager.createSession(playerId, socket.id, finalUsername, role, data.roomId);
                // --- COLOR COLLISION HANDLING ---
                // Assuming data contains gameData (it usually comes from the client join logic if we sync it)
                // If the client sends { ...data, gameData: { color: ... } }
                const inputGameData = data.gameData || {};
                const myColor = inputGameData.color;
                if (myColor && role === "player") {
                    // Check against other players
                    let collision = false;
                    for (const p of room.players.values()) {
                        if (p.id === playerId)
                            continue; // Skip self if reusing (though this block is for new session usually)
                        const otherColor = p.gameData?.color;
                        if (otherColor && this.areColorsSimilar(myColor, otherColor)) {
                            collision = true;
                            break;
                        }
                    }
                    if (collision) {
                        console.log(`Color collision for ${finalUsername}. Changing color.`);
                        // Default switch: if collision, pick Blue (#0000FF) or Red (#FF0000) depending on what's taken?
                        // User said: "if too similar... change to blue"
                        // But if blue is taken, maybe red.
                        // Let's safe-check Blue first.
                        // If blue is also taken, fallback to random? Or just Green.
                        inputGameData.color = "#0000FF"; // Try Blue
                        // Verify again
                        for (const p of room.players.values()) {
                            if (p.gameData?.color &&
                                this.areColorsSimilar(inputGameData.color, p.gameData.color)) {
                                inputGameData.color = "#00FF00"; // Fallback to Green
                                break;
                            }
                        }
                    }
                }
                if (Object.keys(inputGameData).length > 0) {
                    playerSession.gameData = {
                        ...playerSession.gameData,
                        ...inputGameData,
                    };
                }
            }
            // Оновлюємо прив'язку сесії до поточної кімнати (якщо змінилась)
            SessionManager.updatePlayerRoom(playerId, room.id);
            // 1. Оновлюємо менеджери кімнат (Networking шар)
            if (role === "player") {
                room.players.set(playerId, playerSession);
                // 2. ВАЖЛИВО: Оновлюємо СТАН гри через логіку (Game Logic шар)
                const gameLogic = GameRegistry.getGameLogic(room.gameType);
                // Перевіряємо чи гравець вже є в стейті (щоб не дублювати або не скидати)
                let alreadyInState = false;
                if (Array.isArray(room.state.players)) {
                    alreadyInState = room.state.players.includes(playerId);
                }
                else if (room.state.playerIds) {
                    const pIds = room.state.playerIds;
                    alreadyInState =
                        pIds.white === playerId ||
                            pIds.black === playerId ||
                            Object.values(pIds).includes(playerId);
                }
                if (!alreadyInState) {
                    room.state = gameLogic.addPlayer(room.state, {
                        id: playerId,
                        username,
                        isOnline: true,
                    });
                    // Оновлюємо історію, щоб новий стан зберігся
                    room.stateHistory = [structuredClone(room.state)];
                }
                else {
                    // Якщо гравець вже є, оновлюємо його статус в стейті (можливо логіка гри цього вимагає)
                    // Наприклад, для ConnectFour ми просто впевнюємось що він там є.
                }
            }
            else {
                room.spectators.set(playerId, playerSession);
            }
            // ВАЖЛИВО: Позначаємо гравця як ONLINE
            playerSession.isOnline = true;
            this.socketToPlayerId.set(socket.id, playerId);
            room.lastActivity = Date.now();
            if (room.emptyRoomSince)
                room.emptyRoomSince = undefined;
            await socket.join(data.roomId);
            if (!isRejoining) {
                this.addSystemMessage(room, `${username} joined as ${role}`);
            }
            else {
                this.addSystemMessage(room, `${username} connected`);
            }
            this.io
                .to(data.roomId)
                .emit("playerJoined", this.serializePlayer(playerSession));
            this.io
                .to(data.roomId)
                .emit("roomUpdated", { room: this.serializeRoom(room) });
            // Бродкастимо новий стейт
            await this.broadcastGameState(room);
            const gameLogic = GameRegistry.getGameLogic(room.gameType);
            const myView = role === "player"
                ? gameLogic.getPlayerView(room.state, playerId)
                : gameLogic.getSpectatorView(room.state);
            socket.emit("roomJoined", {
                room: { ...this.serializeRoom(room), state: myView },
                player: this.serializePlayer(playerSession),
            });
            return { success: true, data: { playerId } };
        }
        catch (error) {
            console.error("Error joining room:", error);
            return {
                success: false,
                error: { code: "INTERNAL_ERROR", message: "Failed to join room" },
            };
        }
    }
    // --- Make Move ---
    async makeMove(socket, moveData) {
        try {
            const playerId = this.socketToPlayerId.get(socket.id);
            if (!playerId)
                return {
                    success: false,
                    error: { code: "NOT_IN_ROOM", message: "Not in room" },
                };
            const roomId = SessionManager.getPlayerRoom(playerId);
            if (!roomId)
                return {
                    success: false,
                    error: { code: "NOT_IN_ROOM", message: "Not in room" },
                };
            const room = this.rooms.get(roomId);
            if (!room)
                return {
                    success: false,
                    error: { code: "ROOM_NOT_FOUND", message: "Room not found" },
                };
            const playerSession = room.players.get(playerId);
            if (!playerSession)
                return {
                    success: false,
                    error: { code: "NOT_PLAYER", message: "Spectators cannot play" },
                };
            if (!RoleManager.hasPermission(room.rolePermissions, playerSession.role, "canPlay")) {
                return {
                    success: false,
                    error: {
                        code: "PERMISSION_DENIED",
                        message: "No permission to play",
                    },
                };
            }
            const gameLogic = GameRegistry.getGameLogic(room.gameType);
            // Тут тепер state.players містить 2 ID, тому помилки не буде
            const result = gameLogic.applyMove(room.state, moveData, playerId);
            room.stateHistory.push(structuredClone(room.state));
            if (room.stateHistory.length > room.settings.maxUndoSteps)
                room.stateHistory.shift();
            room.redoStack = [];
            room.state = result.newState;
            room.lastActivity = Date.now();
            if (result.isGameFinished) {
                room.status = "finished";
                const winnerName = result.winnerId
                    ? room.players.get(result.winnerId)?.username
                    : "Nobody";
                this.addSystemMessage(room, `Game Over! Winner: ${winnerName}`);
            }
            else {
                room.status = "playing";
            }
            await this.broadcastGameState(room);
            return { success: true };
        }
        catch (error) {
            console.error("Move error:", error.message);
            return {
                success: false,
                error: {
                    code: "INVALID_MOVE",
                    message: error.message || "Invalid move",
                },
            };
        }
    }
    // --- Undo ---
    async undoMove(socket) {
        try {
            const playerId = this.socketToPlayerId.get(socket.id);
            const roomId = this.getPlayerRoom(socket.id);
            if (!roomId || !playerId)
                return {
                    success: false,
                    error: { code: "NOT_FOUND", message: "Room/Player not found" },
                };
            const room = this.rooms.get(roomId);
            if (!room || !room.settings.allowUndo)
                return {
                    success: false,
                    error: { code: "DENIED", message: "Undo disabled" },
                };
            const session = room.players.get(playerId) || room.spectators.get(playerId);
            if (!session ||
                !RoleManager.hasPermission(room.rolePermissions, session.role, "canUndo")) {
                return {
                    success: false,
                    error: { code: "DENIED", message: "Permission denied" },
                };
            }
            if (room.stateHistory.length <= 1)
                return {
                    success: false,
                    error: { code: "NO_HISTORY", message: "Nothing to undo" },
                };
            room.redoStack.push(structuredClone(room.state));
            const prevState = room.stateHistory.pop();
            if (!prevState) {
                return {
                    success: false,
                    error: { code: "NO_HISTORY", message: "Nothing to undo" },
                };
            }
            room.state = prevState;
            room.lastActivity = Date.now();
            await this.broadcastGameState(room);
            return { success: true };
        }
        catch (e) {
            return {
                success: false,
                error: { code: "ERROR", message: "Undo failed" },
            };
        }
    }
    // --- Redo ---
    async redoMove(socket) {
        try {
            const playerId = this.socketToPlayerId.get(socket.id);
            const roomId = this.getPlayerRoom(socket.id);
            if (!roomId || !playerId)
                return {
                    success: false,
                    error: { code: "NOT_FOUND", message: "Not found" },
                };
            const room = this.rooms.get(roomId);
            if (!room || !room.settings.allowUndo)
                return {
                    success: false,
                    error: { code: "DENIED", message: "Redo disabled" },
                };
            if (room.redoStack.length === 0)
                return {
                    success: false,
                    error: { code: "NO_REDO", message: "Nothing to redo" },
                };
            room.stateHistory.push(structuredClone(room.state));
            const nextState = room.redoStack.pop();
            if (!nextState) {
                return {
                    success: false,
                    error: { code: "NO_REDO", message: "Nothing to redo" },
                };
            }
            room.state = nextState;
            room.lastActivity = Date.now();
            await this.broadcastGameState(room);
            return { success: true };
        }
        catch (e) {
            return {
                success: false,
                error: { code: "ERROR", message: "Redo failed" },
            };
        }
    }
    // --- Rejoin ---
    async rejoinRoom(socket, data) {
        try {
            const room = this.rooms.get(data.roomId);
            if (!room)
                return {
                    success: false,
                    error: { code: "ROOM_NOT_FOUND", message: "Room not found" },
                };
            const session = SessionManager.getSession(data.playerId);
            if (!session)
                return {
                    success: false,
                    error: { code: "SESSION_EXPIRED", message: "Session expired" },
                };
            SessionManager.setPlayerOnline(data.playerId, socket.id);
            this.socketToPlayerId.set(socket.id, data.playerId);
            await socket.join(data.roomId);
            const roomPlayer = room.players.get(data.playerId) || room.spectators.get(data.playerId);
            if (roomPlayer) {
                roomPlayer.socketId = socket.id;
                roomPlayer.isOnline = true;
            }
            const gameLogic = GameRegistry.getGameLogic(room.gameType);
            const myView = room.players.has(data.playerId)
                ? gameLogic.getPlayerView(room.state, data.playerId)
                : gameLogic.getSpectatorView(room.state);
            socket.emit("sessionRestored", {
                room: { ...this.serializeRoom(room), state: myView },
                player: this.serializePlayer(session),
                gameData: session.gameData,
            });
            this.addSystemMessage(room, `${session.username} reconnected`);
            this.io
                .to(data.roomId)
                .emit("roomUpdated", { room: this.serializeRoom(room) });
            return { success: true };
        }
        catch (error) {
            return {
                success: false,
                error: { code: "ERROR", message: "Rejoin failed" },
            };
        }
    }
    // --- Leave ---
    async leaveRoom(socket) {
        try {
            const playerId = this.socketToPlayerId.get(socket.id);
            if (!playerId)
                return { success: true, data: {} };
            const roomId = SessionManager.getPlayerRoom(playerId);
            if (roomId) {
                await this.handlePlayerRemoval(roomId, playerId, "leave");
                await socket.leave(roomId);
            }
            this.socketToPlayerId.delete(socket.id);
            SessionManager.removePlayerFromRoom(playerId);
            return { success: true, data: { roomId } };
        }
        catch (error) {
            return {
                success: false,
                error: { code: "ERROR", message: "Leave failed" },
            };
        }
    }
    async startGame(socket, options = null) {
        const playerId = this.socketToPlayerId.get(socket.id);
        const roomId = this.getPlayerRoom(socket.id);
        if (!roomId || !playerId)
            return {
                success: false,
                error: { code: "NOT_FOUND", message: "Not in room" },
            };
        const room = this.rooms.get(roomId);
        if (!room)
            return {
                success: false,
                error: { code: "NOT_FOUND", message: "Room not found" },
            };
        if (room.adminId !== playerId) {
            return {
                success: false,
                error: { code: "DENIED", message: "Only admin can start game" },
            };
        }
        if (room.players.size < 2) {
            return {
                success: false,
                error: {
                    code: "NOT_ENOUGH_PLAYERS",
                    message: "Need at least 2 players",
                },
            };
        }
        // Змінюємо статус
        room.status = "playing";
        room.activeVote = null;
        // Скидаємо стейт гри до початкового (на всяк випадок)
        const gameLogic = GameRegistry.getGameLogic(room.gameType);
        const playerProfiles = Array.from(room.players.values()).map((p) => ({
            id: p.id,
            username: p.username,
            isOnline: p.isOnline,
            gameData: p.gameData,
        }));
        room.state = gameLogic.getInitialState(options, playerProfiles);
        room.stateHistory = [structuredClone(room.state)];
        room.redoStack = [];
        // Повідомляємо всіх, що гра почалась
        this.io.to(roomId).emit("gameStarted", { roomId });
        // Також надсилаємо оновлений стейт
        this.io.to(roomId).emit("roomUpdated", { room: this.serializeRoom(room) });
        await this.broadcastGameState(room);
        return { success: true };
    }
    // --- Update Player Data (Color, etc) ---
    async updatePlayerData(socket, gameData) {
        const playerId = this.socketToPlayerId.get(socket.id);
        const roomId = this.getPlayerRoom(socket.id);
        if (!roomId || !playerId)
            return {
                success: false,
                error: { code: "NOT_FOUND", message: "Not in room" },
            };
        const room = this.rooms.get(roomId);
        if (!room)
            return {
                success: false,
                error: { code: "NOT_FOUND", message: "Room not found" },
            };
        const player = room.players.get(playerId);
        if (!player)
            return {
                success: false,
                error: { code: "NOT_FOUND", message: "Player not found" },
            };
        // Оновлюємо дані (наприклад, колір)
        if (gameData) {
            player.gameData = { ...player.gameData, ...gameData };
            // Якщо передали username в gameData (хоча краще окремо, але для простоти хай буде тут або окремим полем)
            if (gameData.username) {
                player.username = SecurityManager.sanitizeUsername(gameData.username);
            }
        }
        this.io.to(roomId).emit("roomUpdated", { room: this.serializeRoom(room) });
        return { success: true };
    }
    // --- Generic Vote Handler ---
    async handleVote(socket, type) {
        const playerId = this.socketToPlayerId.get(socket.id);
        const roomId = this.getPlayerRoom(socket.id);
        if (!roomId || !playerId)
            return {
                success: false,
                error: { code: "AUTH", message: "Not authorized" },
            };
        const room = this.rooms.get(roomId);
        if (!room)
            return {
                success: false,
                error: { code: "NO_ROOM", message: "Room not found" },
            };
        if (room.state.gameStartTime && Date.now() < room.state.gameStartTime) {
            return {
                success: false,
                error: { code: "GAME_STARTING", message: "Wait for game to start" },
            };
        }
        // Ініціалізація або зміна типу голосування
        if (room.activeVote && room.activeVote.type === type) {
            // Якщо голосування того ж типу
            if (room.activeVote.voters.includes(playerId)) {
                // Вже голосував -> скасовуємо голос
                room.activeVote.voters = room.activeVote.voters.filter((id) => id !== playerId);
                // Якщо голосів не залишилось - видаляємо голосування
                if (room.activeVote.voters.length === 0) {
                    room.activeVote = null;
                }
                this.io
                    .to(roomId)
                    .emit("roomUpdated", { room: this.serializeRoom(room) });
                return { success: true };
            }
            // Якщо не голосував -> додаємо (піде далі)
        }
        else {
            // Інший тип або немає голосування -> починаємо нове
            room.activeVote = {
                type: type,
                voters: [],
            };
        }
        // Додаємо голос
        room.activeVote.voters.push(playerId);
        let requiredVotes = room.players.size;
        if (type === "resign") {
            requiredVotes = 1;
        }
        const currentVotes = room.activeVote.voters.length;
        this.addSystemMessage(room, `${room.players.get(playerId)?.username} voted for ${type} (${currentVotes}/${requiredVotes})`);
        if (currentVotes >= requiredVotes) {
            // ВАЖЛИВО: Спочатку очищаємо голоси!
            // Щоб serializedRoom, який полетить у executeVoteAction, вже був чистим
            room.activeVote = null;
            // Тепер виконуємо дію (яка надішле оновлений стейт клієнтам)
            await this.executeVoteAction(room, type, playerId);
        }
        else {
            // Якщо голосів ще недостатньо - просто оновлюємо прогрес
            this.io
                .to(roomId)
                .emit("roomUpdated", { room: this.serializeRoom(room) });
        }
        return { success: true };
    }
    // Виконавець дій
    async executeVoteAction(room, type, initiatorId) {
        switch (type) {
            case "restart":
                await this.performGameRestart(room);
                break;
            case "pause":
                this.togglePause(room);
                break;
            case "undo":
                await this.performGameUndo(room);
                break;
            case "draw":
                await this.performGameDraw(room);
                break;
            case "resign":
                if (initiatorId)
                    await this.performGameResign(room, initiatorId);
                break;
        }
    }
    async performGameUndo(room) {
        if (room.stateHistory.length <= 1)
            return;
        room.redoStack.push(structuredClone(room.state));
        const prevState = room.stateHistory.pop();
        if (prevState) {
            room.state = prevState;
            room.lastActivity = Date.now();
            this.addSystemMessage(room, "⏪ Move undone by vote");
            this.io.to(room.id).emit("roomUpdated", { room: this.serializeRoom(room) });
            await this.broadcastGameState(room);
        }
    }
    async performGameDraw(room) {
        room.status = "finished";
        room.state.winner = "draw";
        this.addSystemMessage(room, "🤝 Match ended in a draw");
        this.io.to(room.id).emit("roomUpdated", { room: this.serializeRoom(room) });
        await this.broadcastGameState(room);
    }
    async performGameResign(room, initiatorId) {
        room.status = "finished";
        const initiatorProfile = room.players.get(initiatorId);
        if (room.gameType === "chess") {
            const pIds = room.state.playerIds;
            if (pIds) {
                const initiatorColor = pIds.white === initiatorId ? "white" : "black";
                room.state.winner = initiatorColor === "white" ? "black" : "white";
                room.state.winReason = "resign";
            }
        }
        else {
            let opponentId = null;
            for (const p of room.players.keys()) {
                if (p !== initiatorId) {
                    opponentId = p;
                    break;
                }
            }
            room.state.winner = opponentId;
            room.state.winReason = "resign";
        }
        this.addSystemMessage(room, `🏳️ ${initiatorProfile?.username} resigned`);
        this.io.to(room.id).emit("roomUpdated", { room: this.serializeRoom(room) });
        await this.broadcastGameState(room);
    }
    // Той самий метод рестарту, що ми писали раніше (тільки тепер він приватний helper)
    async performGameRestart(room) {
        room.status = "playing";
        room.activeVote = null; // Гарантована очистка
        room.redoStack = [];
        const gameLogic = GameRegistry.getGameLogic(room.gameType);
        const playerProfiles = Array.from(room.players.values()).map((p) => ({
            id: p.id,
            username: p.username,
            isOnline: p.isOnline,
            gameData: p.gameData,
        }));
        room.state = gameLogic.getInitialState(null, playerProfiles);
        room.stateHistory = [structuredClone(room.state)];
        this.addSystemMessage(room, "🔄 Game restarted!");
        // Спочатку повідомляємо про старт
        this.io.to(room.id).emit("gameStarted", { roomId: room.id });
        // Потім надсилаємо "чисту" кімнату
        this.io.to(room.id).emit("roomUpdated", { room: this.serializeRoom(room) });
        await this.broadcastGameState(room);
    }
    // --- Handle Disconnect (Graceful) ---
    handleDisconnect(socket) {
        const playerId = this.socketToPlayerId.get(socket.id);
        if (!playerId)
            return;
        this.socketToPlayerId.delete(socket.id);
        // We do NOT remove the player immediately. We mark them as offline.
        // FIX: Only mark offline if this socket is the current active socket for the session
        // This prevents race condition where a reconnecting user (new socket) gets marked offline by their old socket disconnecting
        const session = SessionManager.getSession(playerId);
        // If session doesn't exist or this socket is NOT the current active one, ignore offline logic.
        // This means the user has likely already reconnected on another socket.
        if (!session || session.socketId !== socket.id) {
            return;
        }
        SessionManager.setPlayerOffline(playerId);
        const roomId = SessionManager.getPlayerRoom(playerId);
        if (roomId) {
            const room = this.rooms.get(roomId);
            if (room) {
                const player = room.players.get(playerId) || room.spectators.get(playerId);
                if (player) {
                    player.isOnline = false;
                    // Notify others
                    this.io
                        .to(roomId)
                        .emit("roomUpdated", { room: this.serializeRoom(room) });
                }
            }
        }
    }
    // --- Heartbeat ---
    async handleHeartbeat(socket) {
        const playerId = this.socketToPlayerId.get(socket.id);
        if (!playerId)
            return { success: false };
        const roomId = SessionManager.getPlayerRoom(playerId);
        if (!roomId)
            return { success: false };
        const room = this.rooms.get(roomId);
        if (!room)
            return { success: false };
        room.lastActivity = Date.now();
        return { success: true };
    }
    // --- Check Active Session ---
    async checkActiveSession(socket, userId) {
        const roomId = SessionManager.getPlayerRoom(userId);
        if (!roomId)
            return { success: true, data: { roomId: null } };
        const room = this.rooms.get(roomId);
        if (!room) {
            // Cleanup orphan session
            SessionManager.removePlayerFromRoom(userId);
            return { success: true, data: { roomId: null } };
        }
        return { success: true, data: { roomId } };
    }
    // --- Helpers ---
    async broadcastGameState(room) {
        const gameLogic = GameRegistry.getGameLogic(room.gameType);
        const sockets = await this.io.in(room.id).fetchSockets();
        const spectatorView = gameLogic.getSpectatorView(room.state);
        for (const s of sockets) {
            const pid = this.socketToPlayerId.get(s.id);
            if (!pid)
                continue;
            let view;
            if (room.players.has(pid)) {
                view = gameLogic.getPlayerView(room.state, pid);
            }
            else {
                view = spectatorView;
            }
            s.emit("gameStateUpdated", {
                state: view,
                canUndo: room.stateHistory.length > 1,
                canRedo: room.redoStack.length > 0,
            });
        }
    }
    addSystemMessage(room, text) {
        const msg = {
            id: SecurityManager.generateMessageId(),
            userId: "system",
            username: "System",
            text,
            timestamp: Date.now(),
            type: "system",
        };
        room.chatHistory.push(msg);
        if (room.chatHistory.length > 100)
            room.chatHistory.shift();
        this.io.to(room.id).emit("chatMessage", msg);
    }
    async checkTimeouts() {
        const now = Date.now();
        for (const room of this.rooms.values()) {
            if (room.status !== "playing" || room.state.isFinished)
                continue;
            let currentPlayerId = room.state.currentTurn;
            if (!currentPlayerId)
                continue;
            // [CHESS FIX] Map color to ID if needed
            if (room.gameType === "chess" && room.state.playerIds) {
                currentPlayerId = room.state.playerIds[currentPlayerId];
            }
            if (!currentPlayerId)
                continue; // Should not happen if state is invalid
            const timer = room.state.timers?.[currentPlayerId];
            if (!timer)
                continue;
            const timeSpent = Math.max(0, now - timer.lastMoveTimestamp);
            const totalTimeLeft = timer.totalTime - timeSpent;
            // 1. Загальний час (Тут все ще програш)
            if (totalTimeLeft <= 0) {
                await this.handleTimeoutLoss(room, currentPlayerId, "Total time is up!");
                continue;
            }
            // 2. Час на хід
            let turnLimit = 25 * 1000 + 500; // Default (Connect Four) 25s
            if (room.gameType === "chess") {
                // В шахах немає ліміту на хід (тільки загальний час)
                turnLimit = 100 * 60 * 1000;
            }
            if (timeSpent > turnLimit) {
                const gameLogic = GameRegistry.getGameLogic(room.gameType);
                // Перевіряємо, чи гра підтримує обробку таймауту (наш новий метод)
                if (gameLogic.handleTurnTimeout) {
                    const result = gameLogic.handleTurnTimeout(room.state, currentPlayerId);
                    room.state = result.newState;
                    room.lastActivity = now;
                    if (result.message) {
                        const playerName = room.players.get(currentPlayerId)?.username || "Player";
                        this.addSystemMessage(room, `⌛ ${playerName} ${result.message}`);
                    }
                    if (result.isGameFinished) {
                        room.status = "finished";
                        const winnerName = result.winnerId
                            ? room.players.get(result.winnerId)?.username
                            : "Nobody";
                        this.addSystemMessage(room, `Game Over! Winner: ${winnerName}`);
                    }
                    // Оновлюємо всіх
                    await this.broadcastGameState(room);
                }
                else {
                    // Fallback для ігор, які ще не мають handleTurnTimeout
                    await this.handleTimeoutLoss(room, currentPlayerId, "Turn time is up!");
                }
            }
        }
    }
    // Helper для програшу (щоб не дублювати код)
    async handleTimeoutLoss(room, loserId, reason) {
        if (room.state.timers && room.state.timers[loserId]) {
            room.state.timers[loserId].totalTime = 0;
        }
        room.state.isFinished = true;
        // Detect Winner
        let winnerId = null;
        if (room.gameType === "chess" && room.state.playerIds) {
            // Chess: Winner is COLOR (e.g. "white"), but winnerId output expects ID usually?
            // Wait, room.state.winner in Chess is "white" | "black".
            // But Game Logic usually expects ID for "winnerId" in events, but State stores Color.
            // Let's set State correctly first.
            const loserColor = room.state.playerIds.white === loserId ? "white" : "black";
            const winnerColor = loserColor === "white" ? "black" : "white";
            room.state.winner = winnerColor;
            winnerId = room.state.playerIds[winnerColor];
        }
        else if (Array.isArray(room.state.players)) {
            // ConnectFour style
            winnerId =
                room.state.players.find((id) => id !== loserId) || null;
            room.state.winner = winnerId;
        }
        room.status = "finished";
        // Fallback name if we found an ID
        const winnerName = winnerId
            ? room.players.get(winnerId)?.username
            : "Nobody";
        this.addSystemMessage(room, `⏳ ${reason} Winner: ${winnerName}`);
        await this.broadcastGameState(room);
    }
    async togglePause(room) {
        const now = Date.now();
        if (room.status === "playing") {
            // СТАВИМО ПАУЗУ
            room.status = "paused";
            room.pausedAt = now;
            this.addSystemMessage(room, "⏸ Game paused by voting");
        }
        else if (room.status === "paused") {
            // ЗНІМАЄМО ПАУЗУ
            room.status = "playing";
            // Магія часу: коригуємо таймстемпи
            if (room.pausedAt) {
                const pauseDuration = now - room.pausedAt;
                // Додаємо час паузи до lastMoveTimestamp кожного гравця
                // Це ніби "вирізає" час паузи з історії
                if (room.state.timers) {
                    Object.values(room.state.timers).forEach((timer) => {
                        timer.lastMoveTimestamp += pauseDuration;
                    });
                }
                room.pausedAt = undefined;
            }
            this.addSystemMessage(room, "▶ Game resumed");
        }
        await this.broadcastGameState(room);
        this.io.to(room.id).emit("roomUpdated", { room: this.serializeRoom(room) });
    }
    getRoomById(roomId) {
        return this.rooms.get(roomId);
    }
    getPlayerRoom(socketId) {
        const playerId = this.socketToPlayerId.get(socketId);
        return playerId ? SessionManager.getPlayerRoom(playerId) : undefined;
    }
    async updateRolePermissions(socket, role, permissions) {
        const playerId = this.socketToPlayerId.get(socket.id);
        if (!playerId)
            return {
                success: false,
                error: { code: "AUTH", message: "Not authenticated" },
            };
        const roomId = this.getPlayerRoom(socket.id);
        if (!roomId)
            return { success: false, error: { code: "NO_ROOM", message: "No room" } };
        const room = this.rooms.get(roomId);
        if (!room)
            return {
                success: false,
                error: { code: "NO_ROOM", message: "Room not found" },
            };
        RoleManager.updateRolePermissions(room.rolePermissions, role, permissions);
        this.io.to(roomId).emit("roomUpdated", { room: this.serializeRoom(room) });
        return { success: true };
    }
    // --- Helper: Central Player Removal ---
    async handlePlayerRemoval(roomId, playerId, reason = "leave") {
        const room = this.rooms.get(roomId);
        if (!room) {
            SessionManager.removePlayerFromRoom(playerId);
            return;
        }
        const session = room.players.get(playerId) || room.spectators.get(playerId);
        const username = session?.username || "Player";
        // 1. Logic for Active Game Resignation (if playing and standard leave/switch)
        // "Timeout" might be handled differently depending on requirements (e.g. grace period),
        // but here we assume if they are removed via timeout, they lose too.
        if (room.status === "playing" && room.players.has(playerId) && session) {
            room.status = "finished";
            const winnerId = Array.from(room.players.keys()).find((id) => id !== playerId);
            const winnerName = winnerId
                ? room.players.get(winnerId)?.username
                : "Nobody";
            room.state.winner = winnerId || null;
            room.state.isFinished = true;
            const message = reason === "switch"
                ? `${username} left the game (started new one). Winner: ${winnerName}`
                : `${username} resigned. Winner: ${winnerName}`;
            this.addSystemMessage(room, message);
            await this.broadcastGameState(room);
        }
        else if (session) {
            // Just a leave message if not playing or spectator
            if (room.status !== "finished") {
                const msg = reason === "switch"
                    ? `${username} switched to another room`
                    : `${username} left the room`;
                this.addSystemMessage(room, msg);
            }
        }
        // 2. Remove from Room Data
        room.players.delete(playerId);
        room.spectators.delete(playerId);
        // 3. Socket operations
        // Note: We might not have the socket instance here if it's a timeout or force switch from new socket
        // We rely on SessionManager or the calling function to handle socket.leave if they have the socket.
        // However, if we can find the socket via ID:
        const socketId = this.socketToPlayerId.forEach((pid, sid) => {
            if (pid === playerId) {
                const s = this.io.sockets.sockets.get(sid);
                if (s)
                    s.leave(roomId);
            }
        });
        // 4. Notify remaining players
        this.io.to(roomId).emit("playerLeft", {
            playerId,
            username,
        });
        this.io.to(roomId).emit("roomUpdated", { room: this.serializeRoom(room) });
        // 5. Admin Transfer
        if (room.adminId === playerId) {
            const newAdmin = room.players.values().next().value ||
                room.spectators.values().next().value;
            if (newAdmin) {
                room.adminId = newAdmin.id;
                newAdmin.role = "admin";
                this.io.to(roomId).emit("adminChanged", {
                    newAdminId: newAdmin.id,
                    username: newAdmin.username,
                });
            }
            else {
                room.adminId = null;
            }
        }
        // 6. Empty Room Check
        if (room.players.size === 0 && room.spectators.size === 0) {
            room.emptyRoomSince = Date.now();
        }
        // 7. Session Cleanup
        SessionManager.removePlayerFromRoom(playerId);
    }
    serializeRoom(room) {
        return {
            id: room.id,
            name: room.name,
            gameType: room.gameType,
            players: Array.from(room.players.values()).map((p) => this.serializePlayer(p)),
            spectators: Array.from(room.spectators.values()).map((p) => this.serializePlayer(p)),
            adminId: room.adminId,
            maxPlayers: room.maxPlayers,
            maxSpectators: room.maxSpectators,
            isPrivate: room.isPrivate,
            state: null,
            chatHistory: room.chatHistory,
            settings: room.settings,
            rolePermissions: RoleManager.serializeRolePermissions(room.rolePermissions),
            createdAt: room.createdAt,
            lastActivity: room.lastActivity,
            status: room.status,
            activeVote: room.activeVote,
        };
    }
    serializePlayer(p) {
        return {
            id: p.id,
            socketId: p.socketId,
            username: p.username,
            role: p.role,
            joinedAt: p.joinedAt,
            isOnline: p.isOnline,
            gameData: p.gameData,
        };
    }
    async cleanupInactiveRooms() {
        const now = Date.now();
        for (const [roomId, room] of this.rooms.entries()) {
            if (room.emptyRoomSince &&
                now - room.emptyRoomSince > room.settings.emptyRoomTimeout) {
                this.rooms.delete(roomId);
            }
            else if (room.settings.autoCleanup &&
                now - room.lastActivity > room.settings.cleanupTimeout) {
                this.io.to(roomId).emit("error", {
                    code: "ROOM_CLOSED",
                    message: "Inactivity timeout",
                });
                this.rooms.delete(roomId);
            }
            else if (room.settings.autoCleanup &&
                room.settings.warningTimeout &&
                now - room.lastActivity >
                    room.settings.cleanupTimeout - room.settings.warningTimeout) {
                // Перевіряємо, чи ми вже надсилали попередження недавно (щоб не спамити)
                // Можна використати окреме поле, але поки що просто емітимо.
                // Клієнт сам розбереться або можна додати room.warningSentAt
                const timeLeft = room.settings.cleanupTimeout - (now - room.lastActivity);
                this.io.to(roomId).emit("inactivityWarning", {
                    message: "Room will be closed soon due to inactivity",
                    timeLeft,
                });
            }
            // --- Cleanup Offline Players ---
            const playerTimeout = room.settings.playerReturnTimeout || 5 * 60 * 1000;
            // Check Players
            // We iterate over a copy of keys to avoid modification issues during iteration
            for (const pid of Array.from(room.players.keys())) {
                const session = room.players.get(pid);
                if (session &&
                    !session.isOnline &&
                    now - session.lastSeen > playerTimeout) {
                    await this.handlePlayerRemoval(roomId, pid, "timeout");
                }
            }
            // Check Spectators
            for (const pid of Array.from(room.spectators.keys())) {
                const session = room.spectators.get(pid);
                if (session &&
                    !session.isOnline &&
                    now - session.lastSeen > playerTimeout) {
                    await this.handlePlayerRemoval(roomId, pid, "timeout");
                }
            }
        }
    }
    getRoomStats() {
        let totalPlayers = 0;
        let totalSpectators = 0;
        let emptyRooms = 0;
        for (const room of this.rooms.values()) {
            totalPlayers += room.players.size;
            totalSpectators += room.spectators.size;
            if (room.players.size === 0 && room.spectators.size === 0) {
                emptyRooms++;
            }
        }
        return {
            totalRooms: this.rooms.size,
            totalPlayers,
            totalSpectators,
            emptyRooms,
        };
    }
    // --- Color Helper ---
    areColorsSimilar(color1, color2, threshold = 100) {
        const hexToRgb = (hex) => {
            const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
            return result
                ? {
                    r: parseInt(result[1], 16),
                    g: parseInt(result[2], 16),
                    b: parseInt(result[3], 16),
                }
                : null;
        };
        const c1 = hexToRgb(color1);
        const c2 = hexToRgb(color2);
        if (!c1 || !c2)
            return false;
        const r = c1.r - c2.r;
        const g = c1.g - c2.g;
        const b = c1.b - c2.b;
        // Euclidean distance
        const distance = Math.sqrt(r * r + g * g + b * b);
        return distance < threshold;
    }
    destroy() {
        clearInterval(this.cleanupInterval);
        clearInterval(this.sessionCleanupInterval);
        clearInterval(this.timeoutInterval);
    }
}
