import { ConnectFourLogic } from "./ConnectFour.js";
// import { BattleshipLogic } from "./Battleship.js";
import { ChessLogic } from "./Chess.js";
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
    "connect-four": new ConnectFourLogic(),
    chess: new ChessLogic(),
    // "battleship": new BattleshipLogic(),
};
