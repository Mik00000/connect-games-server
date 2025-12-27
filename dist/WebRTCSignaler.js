export class WebRTCSignaler {
    constructor(io) { this.io = io; }
    registerSocket(socket) {
        socket.on('offer', (offer, roomId) => {
            socket.to(roomId).emit('offer', offer, socket.id);
        });
        socket.on('answer', (answer, roomId) => {
            socket.to(roomId).emit('answer', answer, socket.id);
        });
        socket.on('ice-candidate', (candidate, roomId) => {
            socket.to(roomId).emit('ice-candidate', candidate, socket.id);
        });
        socket.on('join-webrtc', (roomId) => {
            socket.join(`webrtc_${roomId}`);
        });
    }
}
