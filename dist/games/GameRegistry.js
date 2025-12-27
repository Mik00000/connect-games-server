import { TicTacToeLogic } from "./TicTacToe.js";
import { ConnectFourLogic } from "./ConnecrFour.js";
// import { BattleshipLogic } from "./Battleship.js";
export class GameRegistry {
    static getGameLogic(gameType) {
        const logic = this.games[gameType];
        if (!logic) {
            throw new Error(`Game type '${gameType}' not found`);
        }
        return logic;
    }
}
GameRegistry.games = {
    "tictactoe": new TicTacToeLogic(),
    "connect-four": new ConnectFourLogic(),
    // "battleship": new BattleshipLogic(),
};
