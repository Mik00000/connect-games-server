// ВАЖЛИВО: Змінив на 7, щоб співпадало з твоїм клієнтом!
const MAX_ROWS = 7;
const MAX_COLS = 7;
export class ConnectFourLogic {
    getInitialState(config, players) {
        return {
            // Створюємо поле 7x7
            field: Array.from({ length: MAX_ROWS }, () => Array(MAX_COLS).fill(0)),
            currentTurn: players[0].id,
            players: players.map((p) => p.id),
            winner: null,
            isFinished: false,
            lastChecker: null,
        };
    }
    addPlayer(state, player) {
        if (state.players.length < 2 && !state.players.includes(player.id)) {
            state.players.push(player.id);
        }
        return state;
    }
    removePlayer(state, playerId) {
        return state;
    }
    applyMove(state, move, playerId) {
        if (state.players.length < 2)
            throw new Error("Waiting for second player");
        if (state.isFinished)
            throw new Error("Game is finished");
        if (state.currentTurn !== playerId)
            throw new Error("Not your turn");
        if (move.column < 0 || move.column >= MAX_COLS)
            throw new Error("Invalid column");
        const row = this.getLastEmptyRow(state.field, move.column);
        if (row === null)
            throw new Error("Column is full");
        const newState = structuredClone(state);
        const playerNum = newState.players[0] === playerId ? 1 : 2;
        newState.field[row][move.column] = playerNum;
        newState.lastChecker = [row, move.column];
        if (this.checkVictory(newState.field, row, move.column, playerNum)) {
            newState.winner = playerId;
            newState.isFinished = true;
        }
        else if (this.isBoardFull(newState.field)) {
            newState.winner = null;
            newState.isFinished = true;
        }
        else {
            const nextPlayerId = newState.players.find((id) => id !== playerId);
            if (nextPlayerId) {
                newState.currentTurn = nextPlayerId;
            }
        }
        return {
            newState,
            isGameFinished: newState.isFinished,
            winnerId: newState.winner,
        };
    }
    getPlayerView(state, playerId) {
        return state;
    }
    getSpectatorView(state) {
        return state;
    }
    // --- Helpers ---
    getLastEmptyRow(field, colIndex) {
        // Безпечна перевірка
        for (let row = MAX_ROWS - 1; row >= 0; row--) {
            if (field[row] && field[row][colIndex] === 0)
                return row;
        }
        return null;
    }
    isBoardFull(field) {
        return field.every((row) => row.every((cell) => cell !== 0));
    }
    checkVictory(field, row, col, player) {
        const directions = [
            { dr: 0, dc: 1 },
            { dr: 1, dc: 0 },
            { dr: 1, dc: 1 },
            { dr: 1, dc: -1 },
        ];
        for (const { dr, dc } of directions) {
            let count = 1;
            for (let i = 1; i < 4; i++) {
                const r = row + i * dr;
                const c = col + i * dc;
                if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS || field[r][c] !== player)
                    break;
                count++;
            }
            for (let i = 1; i < 4; i++) {
                const r = row - i * dr;
                const c = col - i * dc;
                if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS || field[r][c] !== player)
                    break;
                count++;
            }
            if (count >= 4)
                return true;
        }
        return false;
    }
}
