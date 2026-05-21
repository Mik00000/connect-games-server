import { IGameLogic, MoveResult, PlayerProfile } from "../types/game-engine.js";

// --- Constants ---
const PLAYER_MAX_GAME_TIME = 10 * 60 * 1000;
const TIME_REWARD_FOR_MOVE = 3 * 1000;

// --- Types ---
export type Piece = {
  type: "pawn" | "rook" | "knight" | "bishop" | "queen" | "king";
  color: "white" | "black";
  hasMoved: boolean;
};

export type Move = {
  from: [number, number];
  to: [number, number];
  piece: Piece["type"];
  captured?: Piece["type"];
  promotion?: Piece["type"];
  flags?: "k" | "p" | "e" | "n" | "q";
  notation: string;
  isCheck?: boolean;
  isMate?: boolean;
};

export type ChessState = {
  board: (Piece | null)[][];
  currentTurn: "white" | "black";
  winner: "white" | "black" | "draw" | null;
  history: Move[];
  playerIds: { white: string; black: string }; // Map role to ID
  isFinished: boolean;
  timers: Record<string, { totalTime: number; lastMoveTimestamp: number }>;
  lastMoveTimestamp: number;
  gameStartTime: number;
};
export type ChessMove = {
  from: [number, number];
  to: [number, number];
  promotion?: Piece["type"];
};
// --- Logic Class ---

export class ChessLogic implements IGameLogic<ChessState, ChessMove> {
  getInitialState(config: any, players: PlayerProfile[]): ChessState {
    const now = Date.now();
    const START_DELAY = 4000; // 4 seconds animation delay
    const gameStartTime = now + START_DELAY;

    const timers: Record<string, any> = {};

    let whiteId = "";
    let blackId = "";

    // Assign colors based on players array order or random if not specified
    // Standard: First player joined or random? server usually passes players array.

    if (players.length >= 2) {
      if (config && config.whitePlayerId) {
        // Explicit selection
        if (config.whitePlayerId === players[0].id) {
          whiteId = players[0].id;
          blackId = players[1].id;
        } else {
          whiteId = players[1].id;
          blackId = players[0].id;
        }
      } else {
        // Default random
        if (Math.random() > 0.5) {
          whiteId = players[0].id;
          blackId = players[1].id;
        } else {
          whiteId = players[1].id;
          blackId = players[0].id;
        }
      }
    } else {
      whiteId = players[0].id;
      blackId = "waiting"; // Should not happen in real playing state
    }

    players.forEach((p) => {
      timers[p.id] = {
        totalTime: PLAYER_MAX_GAME_TIME,
        lastMoveTimestamp: gameStartTime, // Start counting from gameStartTime
      };
    });

    return {
      board: this.initializeBoard(),
      currentTurn: "white",
      winner: null,
      history: [],
      playerIds: { white: whiteId, black: blackId },
      isFinished: false,
      timers,
      lastMoveTimestamp: now,
      gameStartTime,
    };
  }

  addPlayer(state: ChessState, player: PlayerProfile): ChessState {
    // If we were waiting for a second player
    const newState = structuredClone(state);
    if (!state.playerIds.black || state.playerIds.black === "waiting") {
      newState.playerIds.black = player.id;
      // Maybe ensure colors are unique/random?
      // Since getInitialState might have run with 1 player
    }

    // Init timer
    if (!newState.timers[player.id]) {
      newState.timers[player.id] = {
        totalTime: PLAYER_MAX_GAME_TIME,
        lastMoveTimestamp: Date.now(),
      };
    }

    return newState;
  }

  removePlayer(state: ChessState, playerId: string): ChessState {
    return state;
  }

  applyMove(
    state: ChessState,
    move: ChessMove,
    playerId: string,
  ): MoveResult<ChessState> {
    if (state.isFinished) throw new Error("Game is finished");

    // 1. Determine Color
    const isWhite = state.playerIds.white === playerId;
    const isBlack = state.playerIds.black === playerId;
    if (!isWhite && !isBlack) throw new Error("You are not a player");

    const playerColor = isWhite ? "white" : "black";

    if (state.currentTurn !== playerColor) throw new Error("Not your turn");

    // Check Start Delay
    if (state.gameStartTime && Date.now() < state.gameStartTime) {
      throw new Error("Game hasn't started yet");
    }

    const newState = structuredClone(state);
    const { from, to, promotion } = move;

    // 2. Validate Move
    if (!this.isValidMove(newState, from, to)) {
      throw new Error("Invalid move");
    }

    const piece = newState.board[from[0]][from[1]]!;
    const target = newState.board[to[0]][to[1]];

    // 3. Handle Time
    const timer = newState.timers[playerId];
    const now = Date.now();
    if (timer) {
      // Ensure we don't gain time if clock is weird or just started
      const timeSpent = Math.max(0, now - timer.lastMoveTimestamp);

      timer.totalTime -= timeSpent;
      if (timer.totalTime <= 0) {
        timer.totalTime = 0;
        newState.isFinished = true;
        newState.winner = playerColor === "white" ? "black" : "white";
        return {
          newState,
          isGameFinished: true,
          winnerId: newState.playerIds[newState.winner],
        };
      }
      // Increment
      timer.totalTime += TIME_REWARD_FOR_MOVE;
    }

    // 4. Execution
    let captured = target?.type;
    let notation = ""; // We can construct simplified notation or skip

    // Handle Special Moves
    if (piece.type === "pawn" && to[1] !== from[1] && !target) {
      // En Passant
      captured = "pawn";
      newState.board[from[0]][to[1]] = null; // Remove captured pawn
    }

    if (piece.type === "king" && Math.abs(to[1] - from[1]) > 1) {
      // Castling
      this.handleCastling(newState, from, to);
    } else {
      // Normal Move
      newState.board[to[0]][to[1]] = { ...piece, hasMoved: true };
      newState.board[from[0]][from[1]] = null;

      // Promotion
      if (promotion && piece.type === "pawn" && (to[0] === 0 || to[0] === 7)) {
        // Validate promotion type (server trust)
        const promoType = ["queen", "rook", "bishop", "knight"].includes(
          promotion,
        )
          ? promotion
          : "queen";
        newState.board[to[0]][to[1]]!.type = promoType as any;
      }
    }

    // 5. Update State
    const opponentColor = playerColor === "white" ? "black" : "white";
    newState.currentTurn = opponentColor;

    // Update Timers timestamp for next player
    const opponentId = newState.playerIds[opponentColor];
    if (newState.timers[opponentId]) {
      newState.timers[opponentId].lastMoveTimestamp = now;
    }

    // 6. Check Win Conditions (Checkmate / Stalemate)
    if (this.isCheckmate(newState, opponentColor)) {
      newState.winner = playerColor;
      newState.isFinished = true;
    } else if (this.isStalemate(newState, opponentColor)) {
      newState.winner = "draw";
      newState.isFinished = true;
    }

    // Update History
    newState.history.push({
      from,
      to,
      piece: piece.type,
      captured: captured as any,
      promotion,
      notation,
    });

    return {
      newState,
      isGameFinished: newState.isFinished,
      winnerId:
        newState.winner && newState.winner !== "draw"
          ? newState.playerIds[newState.winner]
          : undefined,
    };
  }

  getPlayerView(state: ChessState, playerId: string): ChessState {
    return state; // Open checking
  }

  getSpectatorView(state: ChessState): ChessState {
    return state;
  }
  handleTurnTimeout(
    state: ChessState,
    playerId: string,
  ): MoveResult<ChessState> {
    const newState = structuredClone(state);
    const isWhite = state.playerIds.white === playerId;
    const opponentColor = isWhite ? "black" : "white";

    newState.isFinished = true;
    newState.winner = opponentColor;

    return {
      newState,
      isGameFinished: true,
      winnerId: newState.playerIds[opponentColor],
    };
  }

  // --- Logic Helpers (Ported) ---

  private initializeBoard(): (Piece | null)[][] {
    const backRank: Piece["type"][] = [
      "rook",
      "knight",
      "bishop",
      "queen",
      "king",
      "bishop",
      "knight",
      "rook",
    ];

    const makeRow = (type: Piece["type"] | null, color?: Piece["color"]) => {
      return Array.from({ length: 8 }, () =>
        type ? { type, color: color!, hasMoved: false } : null,
      );
    };

    return Array.from({ length: 8 }, (_, i) => {
      if (i === 0)
        return backRank.map((t) => ({
          type: t,
          color: "black",
          hasMoved: false,
        }));
      if (i === 1) return makeRow("pawn", "black");
      if (i === 6) return makeRow("pawn", "white");
      if (i === 7)
        return backRank.map((t) => ({
          type: t,
          color: "white",
          hasMoved: false,
        }));
      return makeRow(null);
    });
  }

  private isValidMove(
    state: ChessState,
    from: [number, number],
    to: [number, number],
  ): boolean {
    const { board } = state;
    const piece = board[from[0]][from[1]];
    const targetPiece = board[to[0]][to[1]];

    if (!piece) return false;
    if (targetPiece && targetPiece.color === piece.color) return false;

    // Basic rules
    let validShape = false;
    const dRow = to[0] - from[0];
    const dCol = to[1] - from[1];
    const absDRow = Math.abs(dRow);
    const absDCol = Math.abs(dCol);

    switch (piece.type) {
      case "pawn":
        validShape = this.validatePawn(state, from, to, piece);
        break;
      case "knight":
        validShape =
          (absDRow === 2 && absDCol === 1) || (absDRow === 1 && absDCol === 2);
        break;
      case "bishop":
        validShape = absDRow === absDCol && this.isPathClear(board, from, to);
        break;
      case "rook":
        validShape =
          (dRow === 0 || dCol === 0) && this.isPathClear(board, from, to);
        break;
      case "queen":
        validShape =
          (dRow === 0 || dCol === 0 || absDRow === absDCol) &&
          this.isPathClear(board, from, to);
        break;
      case "king":
        validShape = absDRow <= 1 && absDCol <= 1;
        if (!validShape && absDCol === 2 && dRow === 0) {
          return this.isCastlingAvailable(state, from, to);
        }
        break;
    }

    if (!validShape) return false;

    // Check Check
    if (this.wouldBeInCheck(board, from, to)) return false;

    return true;
  }

  private validatePawn(
    state: ChessState,
    from: [number, number],
    to: [number, number],
    piece: Piece,
  ): boolean {
    const dRow = to[0] - from[0];
    const dCol = to[1] - from[1];
    const direction = piece.color === "white" ? -1 : 1;
    const startRow = piece.color === "white" ? 6 : 1;
    const targetPiece = state.board[to[0]][to[1]];

    // 1. Forward 1
    if (dCol === 0 && dRow === direction) return targetPiece === null;
    // 2. Forward 2
    if (dCol === 0 && dRow === 2 * direction && from[0] === startRow) {
      return (
        targetPiece === null &&
        state.board[from[0] + direction][from[1]] === null
      );
    }
    // 3. Capture
    if (Math.abs(dCol) === 1 && dRow === direction) {
      if (targetPiece && targetPiece.color !== piece.color) return true;
      // En Passant
      return this.isEnPassantAvailable(state, from, to);
    }
    return false;
  }

  private isEnPassantAvailable(
    state: ChessState,
    from: [number, number],
    to: [number, number],
  ): boolean {
    const lastMove = state.history[state.history.length - 1];
    if (!lastMove) return false;
    const piece = state.board[from[0]][from[1]];
    if (!piece || piece.type !== "pawn") return false;

    // Check if last move was pawn double jump
    // Simplified: Need to verify if last move.from and last move.to are correct
    // Assuming history stores "from" and "to" coords correctly.
    // Reuse logic:
    const probPawn = state.board[lastMove.to[0]][lastMove.to[1]]; // The piece that moved
    if (!probPawn || probPawn.type !== "pawn") return false; // Should be impossible if history correct but safe check
    if (Math.abs(lastMove.from[0] - lastMove.to[0]) !== 2) return false;

    const isEnemyAdjacent =
      lastMove.to[0] === from[0] && Math.abs(lastMove.to[1] - from[1]) === 1;
    const isMovingToEnemyFile = to[1] === lastMove.to[1];

    return isEnemyAdjacent && isMovingToEnemyFile;
  }

  private isPathClear(
    board: (Piece | null)[][],
    from: [number, number],
    to: [number, number],
  ): boolean {
    const dRow = to[0] - from[0];
    const dCol = to[1] - from[1];
    const stepRow = dRow === 0 ? 0 : dRow > 0 ? 1 : -1;
    const stepCol = dCol === 0 ? 0 : dCol > 0 ? 1 : -1;

    let r = from[0] + stepRow;
    let c = from[1] + stepCol;

    while (r !== to[0] || c !== to[1]) {
      if (board[r][c] !== null) return false;
      r += stepRow;
      c += stepCol;
    }
    return true;
  }

  private isCastlingAvailable(
    state: ChessState,
    from: [number, number],
    to: [number, number],
  ): boolean {
    const { board } = state;
    const king = board[from[0]][from[1]];

    // Determine Rook position based on "to"
    // Short castle: to.col is 6 (G) or 7? Client sends King pos usually.
    // If King moves 2 squares:
    // White Short: E1 -> G1 (7,4 -> 7,6). Rook is at 7,7.
    // White Long: E1 -> C1 (7,4 -> 7,2). Rook is at 7,0.

    if (!king || king.type !== "king" || king.hasMoved) return false;

    const row = from[0];
    const isShort = to[1] > from[1];
    const rookCol = isShort ? 7 : 0;
    const rook = board[row][rookCol];

    if (
      !rook ||
      rook.type !== "rook" ||
      rook.hasMoved ||
      rook.color !== king.color
    )
      return false;

    // Path clear
    const start = Math.min(from[1], rookCol) + 1;
    const end = Math.max(from[1], rookCol);
    for (let c = start; c < end; c++) {
      if (board[row][c] !== null) return false;
    }

    // Safe path (fields king moves through cannot be attacked)
    // King moves from 4 to 6 (short) -> check 4, 5, 6
    // King moves from 4 to 2 (long) -> check 4, 3, 2
    const step = isShort ? 1 : -1;
    const opponent = king.color === "white" ? "black" : "white";

    // Check current square, intermediate, and target
    if (this.isSquareAttacked(board, row, from[1], opponent)) return false;
    if (this.isSquareAttacked(board, row, from[1] + step, opponent))
      return false;
    if (this.isSquareAttacked(board, row, from[1] + step * 2, opponent))
      return false;

    return true;
  }

  private handleCastling(
    state: ChessState,
    from: [number, number],
    to: [number, number],
  ) {
    const row = from[0];
    const isShort = to[1] > from[1];
    const rookCol = isShort ? 7 : 0;
    const newRookCol = isShort ? 5 : 3; // F or D
    // King to is already target

    // Move Rook
    const rook = state.board[row][rookCol]!;
    state.board[row][newRookCol] = { ...rook, hasMoved: true };
    state.board[row][rookCol] = null;

    // Move King (handled by caller logic typically, but caller calls this for special side effects)
    // Caller logic: newState.board[to] = king...
    // So detailed implementation in applyMove handles putting King at TO.
    // WE just need to move Rook here.

    // Wait, applyMove does "Normal Move" logic which just moves 'from' to 'to'.
    // For castling, King moves correctly 2 squares in applyMove.
    // WE must move the ROOK here.

    state.board[to[0]][to[1]] = {
      ...state.board[from[0]][from[1]]!,
      hasMoved: true,
    };
    state.board[from[0]][from[1]] = null;
  }

  private wouldBeInCheck(
    board: (Piece | null)[][],
    from: [number, number],
    to: [number, number],
  ): boolean {
    // Clone board board-level (rows)
    const newBoard = board.map((r) => [...r]);
    const piece = newBoard[from[0]][from[1]]!;

    newBoard[to[0]][to[1]] = piece; // Move
    newBoard[from[0]][from[1]] = null;

    const kingPos = this.findKing(newBoard, piece.color);
    if (!kingPos) return true; // Should not happen

    const opponent = piece.color === "white" ? "black" : "white";
    return this.isSquareAttacked(newBoard, kingPos[0], kingPos[1], opponent);
  }

  private findKing(
    board: (Piece | null)[][],
    color: string,
  ): [number, number] | null {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.type === "king" && p.color === color) return [r, c];
      }
    }
    return null;
  }

  private isSquareAttacked(
    board: (Piece | null)[][],
    r: number,
    c: number,
    attackerColor: "white" | "black",
  ): boolean {
    // Simple scan for attacks
    // 1. Pawn
    const pawnDir = attackerColor === "white" ? 1 : -1; // Attack direction (white pawns attack UP, i.e. r-1 ?)
    // Wait, board[0] is Black side usually (standard diagram).
    // White pawns at row 6 move to 5, 4... (decrements).
    // So White attacks r-1. Black attacks r+1.
    // My Logic: initializeBoard puts Black at 0, 1. White at 6, 7.
    // White moves -1 (up). White Pawns attack [r-1][c+/-1].
    // If we contain a White Pawn at [r+1][c+/-1], it attacks us at [r][c].

    const pawnAttackFromRow = r - (attackerColor === "white" ? -1 : 1); // r + 1 for white attacker?
    // If attacker is white, they are "below" (higher index). They move -1. They attack from r+1.

    if (pawnAttackFromRow >= 0 && pawnAttackFromRow < 8) {
      const cols = [c - 1, c + 1];
      for (let ac of cols) {
        if (ac >= 0 && ac < 8) {
          const p = board[pawnAttackFromRow][ac];
          if (p && p.type === "pawn" && p.color === attackerColor) return true;
        }
      }
    }

    // 2. Knights
    const knights = [
      [-2, -1],
      [-2, 1],
      [-1, -2],
      [-1, 2],
      [1, -2],
      [1, 2],
      [2, -1],
      [2, 1],
    ];
    for (let m of knights) {
      const nr = r + m[0],
        nc = c + m[1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p && p.type === "knight" && p.color === attackerColor) return true;
      }
    }

    // 3. Sliding
    const dirs = [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0], // Rook/Queen
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1], // Bishop/Queen
    ];
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i];
      const isDiagonal = i >= 4;
      let nr = r + d[0];
      let nc = c + d[1];
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p) {
          if (p.color === attackerColor) {
            if (p.type === "queen") return true;
            if (isDiagonal && p.type === "bishop") return true;
            if (!isDiagonal && p.type === "rook") return true;
            if (p.type === "king" && Math.abs(d[0]) <= 1 && Math.abs(d[1]) <= 1)
              return true; // King adjacency
          }
          break; // Blocked
        }
        nr += d[0];
        nc += d[1];
      }
    }

    return false;
  }

  private isCheckmate(state: ChessState, color: "white" | "black"): boolean {
    // 1. Must be in check
    const kingPos = this.findKing(state.board, color);
    if (!kingPos) return false;
    const opponent = color === "white" ? "black" : "white";
    if (!this.isSquareAttacked(state.board, kingPos[0], kingPos[1], opponent))
      return false;

    // 2. No valid moves
    return this.hasNoMoves(state, color);
  }

  private isStalemate(state: ChessState, color: "white" | "black"): boolean {
    const kingPos = this.findKing(state.board, color);
    if (!kingPos) return false;
    const opponent = color === "white" ? "black" : "white";
    if (this.isSquareAttacked(state.board, kingPos[0], kingPos[1], opponent))
      return false;
    return this.hasNoMoves(state, color);
  }

  private hasNoMoves(state: ChessState, color: "white" | "black"): boolean {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = state.board[r][c];
        if (p && p.color === color) {
          // Generate moves (naive slow way, but functional for server correctness)
          // Iterate all standard targets?
          // Optimization: isValidMove checks much. getAvailableMoves logic needed?
          // Let's implement a simple "try all" or port available moves generator.
          // Porting getAvailableMoves is cleaner.

          // Quick scan for ANY valid move
          for (let tr = 0; tr < 8; tr++) {
            for (let tc = 0; tc < 8; tc++) {
              if (this.isValidMove(state, [r, c], [tr, tc])) return false;
            }
          }
        }
      }
    }
    return true;
  }
}
