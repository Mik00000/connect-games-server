export class ChatManager {
    constructor(io) { this.io = io; }
    handleChatMessage(socket, data) {
        const { roomId, text, user } = data;
        this.io.to(roomId).emit('chatMessage', { user, text, timestamp: Date.now() });
    }
}
