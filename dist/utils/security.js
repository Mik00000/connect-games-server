import crypto from "crypto";
export class SecurityManager {
    static hashPassword(password) {
        return crypto
            .createHash(this.HASH_ALGORITHM)
            .update(password + this.SECRET_KEY)
            .digest("hex");
    }
    static verifyPassword(password, hash) {
        return this.hashPassword(password) === hash;
    }
    static generateRoomId() {
        return crypto.randomBytes(4).toString("hex").toUpperCase();
    }
    static generatePlayerId() {
        return crypto.randomBytes(8).toString("hex");
    }
    static generateMessageId() {
        return crypto.randomBytes(8).toString("hex");
    }
    static validateGameStateIntegrity(state, expectedHash) {
        if (!expectedHash)
            return true;
        const stateString = JSON.stringify(state, Object.keys(state).sort());
        const hash = crypto
            .createHash(this.HASH_ALGORITHM)
            .update(stateString + this.SECRET_KEY)
            .digest("hex");
        return hash === expectedHash;
    }
    static generateGameStateHash(state) {
        const stateString = JSON.stringify(state, Object.keys(state).sort());
        return crypto
            .createHash(this.HASH_ALGORITHM)
            .update(stateString + this.SECRET_KEY)
            .digest("hex");
    }
    static isValidSocketId(socketId) {
        return /^[a-zA-Z0-9_-]{10,30}$/.test(socketId);
    }
    static sanitizeRoomName(name) {
        return name.replace(/[<>"'&]/g, "").trim();
    }
    static sanitizeUsername(username) {
        return username.replace(/[<>"'&]/g, "").trim();
    }
}
SecurityManager.HASH_ALGORITHM = "sha256";
SecurityManager.SECRET_KEY = process.env.SECRET_KEY || "default-secret-key-change-in-production";
