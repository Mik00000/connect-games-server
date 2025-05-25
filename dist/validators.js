export const validateGameId = (id) => {
    return /^[a-zA-Z0-9-]{3,20}$/.test(id);
};
export const validateGameType = (type) => {
    const allowedTypes = ["chess", "checkers", "tictactoe"];
    return allowedTypes.includes(type);
};
