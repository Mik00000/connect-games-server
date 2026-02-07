import type { PlayerSession } from "../types/index.js";

export class SessionManager {
  private static sessions = new Map<string, PlayerSession>(); // playerId -> session
  private static playerRoomMap = new Map<string, string>(); // playerId -> roomId

  static createSession(
    playerId: string,
    socketId: string,
    username: string,
    role: string,
    roomId: string,
  ): PlayerSession {
    const now = Date.now();
    const session: PlayerSession = {
      id: playerId,
      socketId,
      username,
      role,
      joinedAt: now,
      lastSeen: now,
      isOnline: true,
      gameData: {},
      wasAdmin: role === "admin",
      adminLostAt: undefined,
    };

    this.sessions.set(playerId, session);
    this.playerRoomMap.set(playerId, roomId);
    return session;
  }

  static getSession(playerId: string): PlayerSession | undefined {
    return this.sessions.get(playerId);
  }

  static updateSession(
    playerId: string,
    updates: Partial<PlayerSession>,
  ): void {
    const session = this.sessions.get(playerId);
    if (session) {
      Object.assign(session, updates);
      session.lastSeen = Date.now();
    }
  }

  static setPlayerOffline(playerId: string): void {
    const session = this.sessions.get(playerId);
    if (session) {
      session.isOnline = false;
      session.lastSeen = Date.now();
    }
  }

  static setPlayerOnline(playerId: string, socketId: string): void {
    const session = this.sessions.get(playerId);
    if (session) {
      session.isOnline = true;
      session.socketId = socketId;
      session.lastSeen = Date.now();
    }
  }

  static canPlayerRejoin(playerId: string, timeoutMs: number): boolean {
    const session = this.sessions.get(playerId);
    if (!session) return false;

    const timeSinceLastSeen = Date.now() - session.lastSeen;
    return timeSinceLastSeen <= timeoutMs;
  }

  static canAdminReturn(playerId: string, timeoutMs: number): boolean {
    const session = this.sessions.get(playerId);
    if (!session || !session.wasAdmin || !session.adminLostAt) return false;

    const timeSinceAdminLost = Date.now() - session.adminLostAt;
    return timeSinceAdminLost <= timeoutMs;
  }

  static markAdminLost(playerId: string): void {
    const session = this.sessions.get(playerId);
    if (session && session.wasAdmin) {
      session.adminLostAt = Date.now();
    }
  }

  static restoreAdminStatus(playerId: string): void {
    const session = this.sessions.get(playerId);
    if (session) {
      session.role = "admin";
      session.adminLostAt = undefined;
    }
  }

  static updatePlayerGameData(
    playerId: string,
    gameData: Record<string, any>,
  ): void {
    const session = this.sessions.get(playerId);
    if (session) {
      session.gameData = { ...session.gameData, ...gameData };
      session.lastSeen = Date.now();
    }
  }

  static getPlayerRoom(playerId: string): string | undefined {
    return this.playerRoomMap.get(playerId);
  }

  static removePlayerFromRoom(playerId: string): void {
    this.playerRoomMap.delete(playerId);
  }

  static updatePlayerRoom(playerId: string, roomId: string): void {
    this.playerRoomMap.set(playerId, roomId);
  }

  static cleanupExpiredSessions(timeoutMs: number): void {
    const now = Date.now();
    const expiredSessions: string[] = [];

    for (const [playerId, session] of this.sessions.entries()) {
      if (!session.isOnline && now - session.lastSeen > timeoutMs) {
        expiredSessions.push(playerId);
      }
    }

    for (const playerId of expiredSessions) {
      this.sessions.delete(playerId);
      this.playerRoomMap.delete(playerId);
    }

    if (expiredSessions.length > 0) {
      console.log(`🧹 Cleaned up ${expiredSessions.length} expired sessions`);
    }
  }

  static getSessionStats(): {
    totalSessions: number;
    onlineSessions: number;
    offlineSessions: number;
  } {
    let onlineSessions = 0;
    let offlineSessions = 0;

    for (const session of this.sessions.values()) {
      if (session.isOnline) {
        onlineSessions++;
      } else {
        offlineSessions++;
      }
    }

    return {
      totalSessions: this.sessions.size,
      onlineSessions,
      offlineSessions,
    };
  }
}
