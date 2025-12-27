export class RoomManager {
    constructor(io) {
        this.rooms = new Map();
        this.io = io;
    }
    handleCreateRoom(socket, data) {
        const { roomId, maxPlayers, initialState } = data;
        if (this.rooms.has(roomId)) {
            socket.emit('error', 'Room already exists');
            return;
        }
        const room = {
            id: roomId,
            players: [socket.id],
            spectators: [],
            admin: socket.id,
            maxPlayers,
            state: initialState,
            undoStack: [],
            redoStack: []
        };
        this.rooms.set(roomId, room);
        socket.join(roomId);
        this.broadcastRoomUpdate(roomId);
    }
    handleJoinRoom(socket, roomId) {
        const room = this.rooms.get(roomId);
        if (!room) {
            socket.emit('error', 'Room does not exist');
            return;
        }
        socket.join(roomId);
        if (room.players.length < room.maxPlayers) {
            room.players.push(socket.id);
            socket.emit('role', 'player');
        }
        else {
            room.spectators.push(socket.id);
            socket.emit('role', 'spectator');
        }
        socket.emit('gameState', room.state);
        this.broadcastRoomUpdate(roomId);
    }
    handleLeaveRoom(socket, roomId) {
        const room = this.rooms.get(roomId);
        if (!room)
            return;
        socket.leave(roomId);
        room.players = room.players.filter(id => id !== socket.id);
        room.spectators = room.spectators.filter(id => id !== socket.id);
        if (socket.id === room.admin) {
            room.admin = room.players[0] || null;
        }
        this.broadcastRoomUpdate(roomId);
    }
    handleMakeMove(socket, data) {
        const room = this.rooms.get(data.roomId);
        if (!room || !room.players.includes(socket.id))
            return;
        // save state for undo
        room.undoStack.push(JSON.parse(JSON.stringify(room.state)));
        room.redoStack = [];
        // apply move: assume client sends full newState
        room.state = data.move;
        this.broadcastRoomUpdate(data.roomId);
    }
    handleUndo(socket, roomId) {
        const room = this.rooms.get(roomId);
        if (!room)
            return;
        const prev = room.undoStack.pop();
        if (prev) {
            room.redoStack.push(JSON.parse(JSON.stringify(room.state)));
            room.state = prev;
            this.broadcastRoomUpdate(roomId);
        }
    }
    handleRedo(socket, roomId) {
        const room = this.rooms.get(roomId);
        if (!room)
            return;
        const next = room.redoStack.pop();
        if (next) {
            room.undoStack.push(JSON.parse(JSON.stringify(room.state)));
            room.state = next;
            this.broadcastRoomUpdate(roomId);
        }
    }
    handleDisconnect(socket) {
        this.rooms.forEach((room, roomId) => {
            if ([...room.players, ...room.spectators].includes(socket.id)) {
                this.handleLeaveRoom(socket, roomId);
            }
        });
    }
    broadcastRoomUpdate(roomId) {
        const room = this.rooms.get(roomId);
        this.io.to(roomId).emit('roomUpdate', {
            players: room.players,
            spectators: room.spectators,
            admin: room.admin,
            maxPlayers: room.maxPlayers,
            state: room.state
        });
    }
}
