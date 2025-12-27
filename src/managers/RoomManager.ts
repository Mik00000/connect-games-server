import type { Server, Socket } from "socket.io";
import type {
  GameRoom,
  PlayerSession,
  CreateRoomData,
  JoinRoomData,
  RejoinRoomData,
  RoomSettings,
  ChatMessage,
  CallbackResponse,
  SerializedGameRoom,
  SerializedPlayer,
  RolePermissions,
} from "../types/index.js";
import { SecurityManager } from "../utils/security.js";
import {
  validateCreateRoom,
  validateJoinRoom,
  ValidationError,
} from "../utils/validation.js";
import { RoleManager } from "../utils/roleManager.js";
import { SessionManager } from "../utils/sessionManager.js";
import { GameRegistry } from "../games/GameRegistry.js";
import { IGameLogic } from "../types/game-engine.js";

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private socketToPlayerId = new Map<string, string>();
  private cleanupInterval: NodeJS.Timeout;
  private sessionCleanupInterval: NodeJS.Timeout;

  constructor(private io: Server) {
    this.cleanupInterval = setInterval(
      () => this.cleanupInactiveRooms(),
      2 * 60 * 1000
    );

    this.sessionCleanupInterval = setInterval(() => {
      SessionManager.cleanupExpiredSessions(30 * 60 * 1000);
    }, 10 * 60 * 1000);
  }

  // --- Create Room ---
  async createRoom(
    socket: Socket,
    data: CreateRoomData
  ): Promise<CallbackResponse> {
    try {
      validateCreateRoom(data);

      const existingPlayerId = this.socketToPlayerId.get(socket.id);
      if (existingPlayerId && SessionManager.getPlayerRoom(existingPlayerId)) {
        return {
          success: false,
          error: {
            code: "ALREADY_IN_ROOM",
            message: "Leave current room first",
          },
        };
      }

      let gameLogic: IGameLogic<any, any>;
      try {
        gameLogic = GameRegistry.getGameLogic(data.gameType);
      } catch (e) {
        return {
          success: false,
          error: {
            code: "INVALID_GAME_TYPE",
            message: "Game type not supported",
          },
        };
      }

      const roomId = SecurityManager.generateRoomId();
      const playerId = SecurityManager.generatePlayerId();
      const now = Date.now();

      const playerSession = SessionManager.createSession(
        playerId,
        socket.id,
        SecurityManager.sanitizeUsername(data.username),
        "admin",
        roomId
      );

      const initialState = gameLogic.getInitialState(data.initialState, [
        { id: playerId, username: playerSession.username, isOnline: true },
      ]);

      const defaultSettings: RoomSettings = {
        allowSpectators: true,
        allowChat: true,
        allowUndo: true,
        maxUndoSteps: 10,
        autoCleanup: true,
        cleanupTimeout: 30 * 60 * 1000,
        adminReturnTimeout: 5 * 60 * 1000,
        playerReturnTimeout: 5 * 60 * 1000,
        emptyRoomTimeout: 5 * 60 * 1000,
        ...data.settings,
      };

      const room: GameRoom = {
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
          ? RoleManager.deserializeRolePermissions(data.rolePermissions as any)
          : RoleManager.getDefaultRolePermissions(),
        createdAt: now,
        lastActivity: now,
        status: "waiting",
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
    } catch (error: any) {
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
  async joinRoom(
    socket: Socket,
    data: JoinRoomData
  ): Promise<CallbackResponse> {
    try {
      validateJoinRoom(data);

      const existingPlayerId = this.socketToPlayerId.get(socket.id);
      if (existingPlayerId && SessionManager.getPlayerRoom(existingPlayerId)) {
        return {
          success: false,
          error: {
            code: "ALREADY_IN_ROOM",
            message: "Leave current room first",
          },
        };
      }

      const room = this.rooms.get(data.roomId);
      if (!room)
        return {
          success: false,
          error: { code: "ROOM_NOT_FOUND", message: "Room does not exist" },
        };

      if (room.isPrivate && room.password) {
        if (
          !data.password ||
          !SecurityManager.verifyPassword(data.password, room.password)
        ) {
          return {
            success: false,
            error: { code: "INVALID_PASSWORD", message: "Invalid password" },
          };
        }
      }

      const playerId = SecurityManager.generatePlayerId();
      const username = SecurityManager.sanitizeUsername(data.username);

      const isNameTaken = [
        ...room.players.values(),
        ...room.spectators.values(),
      ].some((p) => p.username === username);
      if (isNameTaken)
        return {
          success: false,
          error: { code: "USERNAME_TAKEN", message: "Username taken" },
        };

      let role: "player" | "spectator" = "player";
      if (data.asSpectator || room.players.size >= room.maxPlayers) {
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

      const playerSession = SessionManager.createSession(
        playerId,
        socket.id,
        username,
        role,
        data.roomId
      );

      // 1. Оновлюємо менеджери кімнат (Networking шар)
      if (role === "player") {
        room.players.set(playerId, playerSession);

        // 2. ВАЖЛИВО: Оновлюємо СТАН гри через логіку (Game Logic шар)
        const gameLogic = GameRegistry.getGameLogic(room.gameType);
        room.state = gameLogic.addPlayer(room.state, {
          id: playerId,
          username,
          isOnline: true,
        });

        // Оновлюємо історію, щоб новий стан зберігся
        room.stateHistory = [structuredClone(room.state)]; // Скидаємо історію або додаємо новий крок
      } else {
        room.spectators.set(playerId, playerSession);
      }

      this.socketToPlayerId.set(socket.id, playerId);
      room.lastActivity = Date.now();
      if (room.emptyRoomSince) room.emptyRoomSince = undefined;

      await socket.join(data.roomId);
      this.addSystemMessage(room, `${username} joined as ${role}`);

      this.io
        .to(data.roomId)
        .emit("playerJoined", this.serializePlayer(playerSession));
      this.io
        .to(data.roomId)
        .emit("roomUpdated", { room: this.serializeRoom(room) });

      // Бродкастимо новий стейт (де вже 2 гравці)
      await this.broadcastGameState(room);

      const gameLogic = GameRegistry.getGameLogic(room.gameType);
      const myView =
        role === "player"
          ? gameLogic.getPlayerView(room.state, playerId)
          : gameLogic.getSpectatorView(room.state);

      socket.emit("roomJoined", {
        room: { ...this.serializeRoom(room), state: myView },
        player: this.serializePlayer(playerSession),
      });

      return { success: true, data: { playerId } };
    } catch (error) {
      console.error("Error joining room:", error);
      return {
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Failed to join room" },
      };
    }
  }

  // --- Make Move ---
  async makeMove(socket: Socket, moveData: any): Promise<CallbackResponse> {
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

      if (
        !RoleManager.hasPermission(
          room.rolePermissions,
          playerSession.role,
          "canPlay"
        )
      ) {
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
      } else {
        room.status = "playing";
      }

      await this.broadcastGameState(room);

      return { success: true };
    } catch (error: any) {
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
  async undoMove(socket: Socket): Promise<CallbackResponse> {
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

      const session =
        room.players.get(playerId) || room.spectators.get(playerId);
      if (
        !session ||
        !RoleManager.hasPermission(
          room.rolePermissions,
          session.role,
          "canUndo"
        )
      ) {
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
    } catch (e) {
      return {
        success: false,
        error: { code: "ERROR", message: "Undo failed" },
      };
    }
  }

  // --- Redo ---
  async redoMove(socket: Socket): Promise<CallbackResponse> {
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
    } catch (e) {
      return {
        success: false,
        error: { code: "ERROR", message: "Redo failed" },
      };
    }
  }

  // --- Rejoin ---
  async rejoinRoom(
    socket: Socket,
    data: RejoinRoomData
  ): Promise<CallbackResponse> {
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

      const roomPlayer =
        room.players.get(data.playerId) || room.spectators.get(data.playerId);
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
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: { code: "ERROR", message: "Rejoin failed" },
      };
    }
  }

  // --- Leave ---
  async leaveRoom(socket: Socket): Promise<CallbackResponse> {
    try {
      const playerId = this.socketToPlayerId.get(socket.id);
      if (!playerId) return { success: true, data: {} };

      const roomId = SessionManager.getPlayerRoom(playerId);
      if (roomId) {
        const room = this.rooms.get(roomId);
        if (room) {
          const session =
            room.players.get(playerId) || room.spectators.get(playerId);

          room.players.delete(playerId);
          room.spectators.delete(playerId);
          await socket.leave(roomId);

          // ВАЖЛИВО: Можна викликати gameLogic.removePlayer(room.state, playerId) якщо потрібно

          if (session) {
            this.addSystemMessage(room, `${session.username} left the room`);
            this.io
              .to(roomId)
              .emit("playerLeft", { playerId, username: session.username });
            this.io
              .to(roomId)
              .emit("roomUpdated", { room: this.serializeRoom(room) });
          }

          if (room.adminId === playerId) {
            const newAdmin = room.players.values().next().value;
            if (newAdmin) {
              room.adminId = newAdmin.id;
              newAdmin.role = "admin";
              this.io.to(roomId).emit("adminChanged", {
                newAdminId: newAdmin.id,
                username: newAdmin.username,
              });
            } else {
              room.adminId = null;
            }
          }

          if (room.players.size === 0 && room.spectators.size === 0) {
            room.emptyRoomSince = Date.now();
          }
        }
      }

      this.socketToPlayerId.delete(socket.id);
      SessionManager.removePlayerFromRoom(playerId);

      return { success: true, data: { roomId } };
    } catch (error) {
      return {
        success: false,
        error: { code: "ERROR", message: "Leave failed" },
      };
    }
  }

  // --- Helpers ---
  private async broadcastGameState(room: GameRoom) {
    const gameLogic = GameRegistry.getGameLogic(room.gameType);
    const sockets = await this.io.in(room.id).fetchSockets();
    const spectatorView = gameLogic.getSpectatorView(room.state);

    for (const s of sockets) {
      const pid = this.socketToPlayerId.get(s.id);
      if (!pid) continue;

      let view;
      if (room.players.has(pid)) {
        view = gameLogic.getPlayerView(room.state, pid);
      } else {
        view = spectatorView;
      }

      s.emit("gameStateUpdated", {
        state: view,
        canUndo: room.stateHistory.length > 1,
        canRedo: room.redoStack.length > 0,
      });
    }
  }

  private addSystemMessage(room: GameRoom, text: string) {
    const msg: ChatMessage = {
      id: SecurityManager.generateMessageId(),
      userId: "system",
      username: "System",
      text,
      timestamp: Date.now(),
      type: "system",
    };
    room.chatHistory.push(msg);
    if (room.chatHistory.length > 100) room.chatHistory.shift();
    this.io.to(room.id).emit("chatMessage", msg);
  }

  public getRoomById(roomId: string): GameRoom | undefined {
    return this.rooms.get(roomId);
  }

  public getPlayerRoom(socketId: string): string | undefined {
    const playerId = this.socketToPlayerId.get(socketId);
    return playerId ? SessionManager.getPlayerRoom(playerId) : undefined;
  }

  async updateRolePermissions(
    socket: Socket,
    role: string,
    permissions: Partial<RolePermissions>
  ): Promise<CallbackResponse> {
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

  private serializeRoom(room: GameRoom): SerializedGameRoom {
    return {
      id: room.id,
      name: room.name,
      gameType: room.gameType,
      players: Array.from(room.players.values()).map((p) =>
        this.serializePlayer(p)
      ),
      spectators: Array.from(room.spectators.values()).map((p) =>
        this.serializePlayer(p)
      ),
      adminId: room.adminId,
      maxPlayers: room.maxPlayers,
      maxSpectators: room.maxSpectators,
      isPrivate: room.isPrivate,
      state: null,
      chatHistory: room.chatHistory,
      settings: room.settings,
      rolePermissions: RoleManager.serializeRolePermissions(
        room.rolePermissions
      ),
      createdAt: room.createdAt,
      lastActivity: room.lastActivity,
      status: room.status,
    };
  }

  private serializePlayer(p: PlayerSession): SerializedPlayer {
    return {
      id: p.id,
      socketId: p.socketId,
      username: p.username,
      role: p.role,
      joinedAt: p.joinedAt,
      isOnline: p.isOnline,
    };
  }

  private cleanupInactiveRooms() {
    const now = Date.now();
    for (const [roomId, room] of this.rooms.entries()) {
      if (
        room.emptyRoomSince &&
        now - room.emptyRoomSince > room.settings.emptyRoomTimeout
      ) {
        this.rooms.delete(roomId);
      } else if (
        room.settings.autoCleanup &&
        now - room.lastActivity > room.settings.cleanupTimeout
      ) {
        this.io.to(roomId).emit("error", {
          code: "ROOM_CLOSED",
          message: "Inactivity timeout",
        });
        this.rooms.delete(roomId);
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

  destroy() {
    clearInterval(this.cleanupInterval);
    clearInterval(this.sessionCleanupInterval);
  }
}
