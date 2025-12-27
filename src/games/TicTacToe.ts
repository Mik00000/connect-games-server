import { IGameLogic, MoveResult, PlayerProfile } from "../types/game-engine.js";

export interface TTState {
  board: (string | null)[]; // Масив 9 клітинок
  currentTurn: string;      // ID гравця
  players: string[];        // ID гравців [X, O]
  winner: string | null;
  isFinished: boolean;
}

export class TicTacToeLogic implements IGameLogic<TTState, { index: number }> {
  
  getInitialState(config: any, players: PlayerProfile[]): TTState {
    // При створенні є тільки хост
    return {
      board: Array(9).fill(null),
      currentTurn: players[0].id, 
      players: players.map(p => p.id),
      winner: null,
      isFinished: false,
    };
  }

  // ВАЖЛИВО: Цей метод додає другого гравця в логіку гри
  addPlayer(state: TTState, player: PlayerProfile): TTState {
    // Якщо гравців менше 2 і цей гравець ще не в грі - додаємо
    if (state.players.length < 2 && !state.players.includes(player.id)) {
      state.players.push(player.id);
    }
    return state;
  }

  removePlayer(state: TTState, playerId: string): TTState {
    // В хрестиках-нуликах зазвичай не видаляють гравця під час партії, 
    // але можна реалізувати логіку "здався"
    return state;
  }

  applyMove(state: TTState, move: { index: number }, playerId: string): MoveResult<TTState> {
    // 1. Валідація
    if (state.players.length < 2) throw new Error("Waiting for second player");
    if (state.isFinished) throw new Error("Game is already finished");
    if (state.currentTurn !== playerId) throw new Error("Not your turn");
    if (move.index < 0 || move.index > 8) throw new Error("Invalid cell index");
    if (state.board[move.index] !== null) throw new Error("Cell is occupied");

    // 2. Логіка зміни стану
    const newState = structuredClone(state);
    const symbol = newState.players[0] === playerId ? "X" : "O";
    newState.board[move.index] = symbol;

    // 3. Перевірка перемоги
    const winner = this.checkWinner(newState.board);
    const isDraw = !winner && !newState.board.includes(null);

    if (winner) {
      newState.winner = playerId;
      newState.isFinished = true;
    } else if (isDraw) {
      newState.isFinished = true;
      newState.winner = null;
    } else {
      // Передача ходу
      const nextPlayerId = newState.players.find(id => id !== playerId);
      if (nextPlayerId) {
        newState.currentTurn = nextPlayerId;
      }
    }

    return {
      newState,
      isGameFinished: newState.isFinished,
      winnerId: newState.winner
    };
  }

  getPlayerView(state: TTState, playerId: string): any {
    // Всі бачать все
    return state;
  }

  getSpectatorView(state: TTState): any {
    return state;
  }

  private checkWinner(board: (string | null)[]): boolean {
    const lines = [
      [0, 1, 2], [3, 4, 5], [6, 7, 8],
      [0, 3, 6], [1, 4, 7], [2, 5, 8],
      [0, 4, 8], [2, 4, 6]
    ];
    for (let [a, b, c] of lines) {
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return true;
      }
    }
    return false;
  }
}