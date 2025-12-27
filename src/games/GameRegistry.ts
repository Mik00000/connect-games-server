// src/games/GameRegistry.ts
import { IGameLogic } from "../types/game-engine.js";
import { TicTacToeLogic } from "./TicTacToe.js";
import { ConnectFourLogic } from "./ConnecrFour.js";
// import { BattleshipLogic } from "./Battleship.js";
  
export class GameRegistry {
  private static games: Record<string, IGameLogic<any, any>> = {
    "tictactoe": new TicTacToeLogic(),
    "connect-four": new ConnectFourLogic(),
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