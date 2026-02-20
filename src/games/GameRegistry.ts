// src/games/GameRegistry.ts
import { IGameLogic } from "../types/game-engine.js";
import { ConnectFourLogic } from "./ConnectFour.js";
// import { BattleshipLogic } from "./Battleship.js";

import { ChessLogic } from "./Chess.js";

export class GameRegistry {
  private static games: Record<string, IGameLogic<any, any>> = {
    "connect-four": new ConnectFourLogic(),
    chess: new ChessLogic(),
    // "battleship": new BattleshipLogic(),
  };

  static getGameLogic(gameType: string): IGameLogic<any, any> {
    const logic = this.games[gameType];
    if (!logic) {
      throw new Error(`Game type '${gameType}' not found`);
    }
    return logic;
  }
}
