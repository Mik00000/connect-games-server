export const validateGameId = (id: string): boolean => {
  return /^[a-zA-Z0-9-]{3,20}$/.test(id);
};

export const validateGameType = (type: string): boolean => {
  const allowedTypes = ["chess", "checkers", "tictactoe"];
  return allowedTypes.includes(type);
};
