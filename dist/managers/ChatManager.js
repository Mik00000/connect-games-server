import { SecurityManager } from "../utils/security.js";
import { validateChatMessage, ValidationError } from "../utils/validation.js";
import { RoleManager } from "../utils/roleManager.js";
export class ChatManager {
    constructor(io, getRoomById, getPlayerRoom) {
        this.io = io;
        this.getRoomById = getRoomById;
        this.getPlayerRoom = getPlayerRoom;
        this.MAX_MESSAGES_PER_ROOM = 100;
    }
    async sendMessage(socket, text) {
        try {
            validateChatMessage(text);
            const roomId = this.getPlayerRoom(socket.id);
            if (!roomId) {
                return {
                    success: false,
                    error: {
                        code: "NOT_IN_ROOM",
                        message: "You are not in any room",
                    },
                };
            }
            const room = this.getRoomById(roomId);
            if (!room) {
                return {
                    success: false,
                    error: {
                        code: "ROOM_NOT_FOUND",
                        message: "Room does not exist",
                    },
                };
            }
            if (!room.settings.allowChat) {
                return {
                    success: false,
                    error: {
                        code: "CHAT_DISABLED",
                        message: "Chat is disabled in this room",
                    },
                };
            }
            // The issue was using socket.id to find players, but players are stored by playerId
            let player = null;
            let playerId = null;
            // Find playerId by socketId
            for (const [pid, p] of room.players.entries()) {
                if (p.socketId === socket.id) {
                    player = p;
                    playerId = pid;
                    break;
                }
            }
            if (!player) {
                for (const [pid, p] of room.spectators.entries()) {
                    if (p.socketId === socket.id) {
                        player = p;
                        playerId = pid;
                        break;
                    }
                }
            }
            if (!player || !playerId) {
                return {
                    success: false,
                    error: {
                        code: "PLAYER_NOT_FOUND",
                        message: "Player not found in room",
                    },
                };
            }
            if (!RoleManager.hasPermission(room.rolePermissions, player.role, "canChat")) {
                return {
                    success: false,
                    error: {
                        code: "PERMISSION_DENIED",
                        message: "You don't have permission to send messages",
                    },
                };
            }
            // Створюємо повідомлення
            const message = {
                id: SecurityManager.generateMessageId(),
                userId: playerId, // Use playerId instead of socket.id for consistency
                username: player.username,
                text: text.trim(),
                timestamp: Date.now(),
                type: "message",
            };
            // Додаємо до історії кімнати
            if (!room.chatHistory) {
                room.chatHistory = [];
            }
            room.chatHistory.push(message);
            // Обмежуємо кількість повідомлень
            if (room.chatHistory.length > this.MAX_MESSAGES_PER_ROOM) {
                room.chatHistory.shift();
            }
            // Оновлюємо активність кімнати
            room.lastActivity = Date.now();
            // Надсилаємо повідомлення всім в кімнаті
            this.io.to(roomId).emit("chatMessage", message);
            return {
                success: true,
                data: { message },
            };
        }
        catch (error) {
            if (error instanceof ValidationError) {
                return {
                    success: false,
                    error: {
                        code: error.code,
                        message: error.message,
                        details: error.details,
                    },
                };
            }
            console.error("Error sending chat message:", error);
            return {
                success: false,
                error: {
                    code: "INTERNAL_ERROR",
                    message: "Failed to send message",
                },
            };
        }
    }
    sendSystemMessage(roomId, text) {
        const message = {
            id: SecurityManager.generateMessageId(),
            userId: "system",
            username: "System",
            text,
            timestamp: Date.now(),
            type: "system",
        };
        const room = this.getRoomById(roomId);
        if (room) {
            if (!room.chatHistory) {
                room.chatHistory = [];
            }
            room.chatHistory.push(message);
            if (room.chatHistory.length > this.MAX_MESSAGES_PER_ROOM) {
                room.chatHistory.shift();
            }
        }
        this.io.to(roomId).emit("chatMessage", message);
    }
    getChatHistory(roomId) {
        const room = this.getRoomById(roomId);
        return room?.chatHistory || [];
    }
}
