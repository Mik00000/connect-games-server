export class SessionManager {
    static createSession(playerId, socketId, username, role, roomId) {
        const now = Date.now();
        const session = {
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
    static getSession(playerId) {
        return this.sessions.get(playerId);
    }
    static updateSession(playerId, updates) {
        const session = this.sessions.get(playerId);
        if (session) {
            Object.assign(session, updates);
            session.lastSeen = Date.now();
        }
    }
    static setPlayerOffline(playerId) {
        const session = this.sessions.get(playerId);
        if (session) {
            session.isOnline = false;
            session.lastSeen = Date.now();
        }
    }
    static setPlayerOnline(playerId, socketId) {
        const session = this.sessions.get(playerId);
        if (session) {
            session.isOnline = true;
            session.socketId = socketId;
            session.lastSeen = Date.now();
        }
    }
    static canPlayerRejoin(playerId, timeoutMs) {
        const session = this.sessions.get(playerId);
        if (!session)
            return false;
        const timeSinceLastSeen = Date.now() - session.lastSeen;
        return timeSinceLastSeen <= timeoutMs;
    }
    static canAdminReturn(playerId, timeoutMs) {
        const session = this.sessions.get(playerId);
        if (!session || !session.wasAdmin || !session.adminLostAt)
            return false;
        const timeSinceAdminLost = Date.now() - session.adminLostAt;
        return timeSinceAdminLost <= timeoutMs;
    }
    static markAdminLost(playerId) {
        const session = this.sessions.get(playerId);
        if (session && session.wasAdmin) {
            session.adminLostAt = Date.now();
        }
    }
    static restoreAdminStatus(playerId) {
        const session = this.sessions.get(playerId);
        if (session) {
            session.role = "admin";
            session.adminLostAt = undefined;
        }
    }
    static updatePlayerGameData(playerId, gameData) {
        const session = this.sessions.get(playerId);
        if (session) {
            session.gameData = { ...session.gameData, ...gameData };
            session.lastSeen = Date.now();
        }
    }
    static getPlayerRoom(playerId) {
        return this.playerRoomMap.get(playerId);
    }
    static removePlayerFromRoom(playerId) {
        this.playerRoomMap.delete(playerId);
    }
    static updatePlayerRoom(playerId, roomId) {
        this.playerRoomMap.set(playerId, roomId);
    }
    static cleanupExpiredSessions(timeoutMs) {
        const now = Date.now();
        const expiredSessions = [];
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
    static getSessionStats() {
        let onlineSessions = 0;
        let offlineSessions = 0;
        for (const session of this.sessions.values()) {
            if (session.isOnline) {
                onlineSessions++;
            }
            else {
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
SessionManager.sessions = new Map(); // playerId -> session
SessionManager.playerRoomMap = new Map(); // playerId -> roomId
