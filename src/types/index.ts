export interface GameState {
  [key: string]: any;
}

export interface PlayerSession {
  id: string;
  socketId: string;
  username: string;
  role: string;
  joinedAt: number;
  lastSeen: number;
  isOnline: boolean;
  gameData: Record<string, any>; // Збереження ігрових даних гравця
  wasAdmin: boolean; // Чи був гравець адміністратором
  adminLostAt?: number; // Коли втратив роль адміністратора
}

export type VoteType = "restart" | "draw" | "pause" | "undo" | "resign";

export interface VoteState {
  type: VoteType;
  voters: string[]; // ID гравців, які проголосували "ЗА"
}

export interface Player {
  id: string;
  socketId: string;
  username: string;
  role: string;
  joinedAt: number;
  isOnline: boolean;
}

export interface PlayerTimer {
  totalTime: number; // Загальний час на гру (наприклад, 4 хв)
  turnTime: number; // Час на хід (наприклад, 25 сек)
  lastMoveTimestamp: number; // Коли почався відлік
}

export interface RolePermissions {
  canPlay: boolean;
  canChat: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canKickPlayers: boolean;
  canChangeSettings: boolean;
  canTransferAdmin: boolean;
  canViewGameState: boolean;
  canSpectate: boolean;
  canStartGame: boolean;
  [key: string]: boolean;
}

export interface GameRoom {
  id: string;
  name: string;
  gameType: string;
  players: Map<string, PlayerSession>;
  spectators: Map<string, PlayerSession>;
  adminId: string | null;
  originalAdminId: string | null; // Початковий адміністратор
  maxPlayers: number;
  maxSpectators: number;
  isPrivate: boolean;
  password?: string;
  state: GameState;
  stateHistory: GameState[];
  redoStack: GameState[];
  chatHistory: ChatMessage[];
  settings: RoomSettings;
  rolePermissions: Map<string, RolePermissions>;
  createdAt: number;
  lastActivity: number;
  emptyRoomSince?: number; // Коли кімната стала порожньою
  status: RoomStatus;
  activeVote: VoteState | null;
  pausedAt?: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  text: string;
  timestamp: number;
  type: "message" | "system" | "action";
}

export interface RoomSettings {
  allowSpectators: boolean;
  allowChat: boolean;
  allowUndo: boolean;
  maxUndoSteps: number;
  autoCleanup: boolean;
  cleanupTimeout: number;
  adminReturnTimeout: number; // Час для повернення адміністратора (мс)
  playerReturnTimeout: number; // Час для повернення гравця (мс)
  emptyRoomTimeout: number; // Час збереження порожньої кімнати (мс)
  warningTimeout?: number; // Час до видалення, коли показувати попередження (мс)
}

export type RoomStatus = "waiting" | "playing" | "paused" | "finished";

// Серіалізовані версії для передачі по мережі
export interface SerializedPlayer {
  id: string;
  socketId: string;
  username: string;
  role: string;
  joinedAt: number;
  isOnline: boolean;
  gameData?: Record<string, any>;
}

export interface SerializedGameRoom {
  id: string;
  name: string;
  gameType: string;
  players: SerializedPlayer[];
  spectators: SerializedPlayer[];
  adminId: string | null;
  maxPlayers: number;
  maxSpectators: number;
  isPrivate: boolean;
  state: GameState | null;
  chatHistory: ChatMessage[];
  settings: RoomSettings;
  rolePermissions: Record<string, RolePermissions>;
  createdAt: number;
  lastActivity: number;
  status: RoomStatus;
  activeVote: VoteState | null;
}

export interface ServerToClientEvents {
  roomCreated: (data: { roomId: string; room: SerializedGameRoom }) => void;
  roomJoined: (data: {
    room: SerializedGameRoom;
    player: SerializedPlayer;
  }) => void;
  roomLeft: (data: { roomId: string }) => void;
  roomUpdated: (data: { room: SerializedGameRoom }) => void;
  gameStateUpdated: (data: {
    state: GameState;
    canUndo: boolean;
    canRedo: boolean;
  }) => void;
  chatMessage: (message: ChatMessage) => void;
  playerJoined: (player: SerializedPlayer) => void;
  playerLeft: (data: { playerId: string; username: string }) => void;
  adminChanged: (data: { newAdminId: string; username: string }) => void;
  sessionRestored: (data: {
    room: SerializedGameRoom;
    player: SerializedPlayer;
    gameData: Record<string, any>;
  }) => void;
  error: (data: { code: string; message: string; details?: any }) => void;
  rateLimited: (data: { message: string; retryAfter: number }) => void;
  gameStarted: (data: { roomId: string }) => void;
  inactivityWarning: (data: { message: string; timeLeft: number }) => void;
}

export interface ClientToServerEvents {
  createRoom: (
    data: CreateRoomData,
    callback: (response: CallbackResponse) => void,
  ) => void;
  joinRoom: (
    data: JoinRoomData,
    callback: (response: CallbackResponse) => void,
  ) => void;
  rejoinRoom: (
    data: RejoinRoomData,
    callback: (response: CallbackResponse) => void,
  ) => void;
  leaveRoom: (callback: (response: CallbackResponse) => void) => void;
  updateGameState: (
    data: { state: GameState },
    callback: (response: CallbackResponse) => void,
  ) => void;
  updatePlayerData: (
    data: { gameData: Record<string, any> },
    callback: (response: CallbackResponse) => void,
  ) => void;
  sendChatMessage: (
    data: { text: string },
    callback: (response: CallbackResponse) => void,
  ) => void;
  undoMove: (callback: (response: CallbackResponse) => void) => void;
  redoMove: (callback: (response: CallbackResponse) => void) => void;
  updateRoomSettings: (
    data: Partial<RoomSettings>,
    callback: (response: CallbackResponse) => void,
  ) => void;
  updateRolePermissions: (
    data: { role: string; permissions: Partial<RolePermissions> },
    callback: (response: CallbackResponse) => void,
  ) => void;
  kickPlayer: (
    data: { playerId: string },
    callback: (response: CallbackResponse) => void,
  ) => void;
  transferAdmin: (
    data: { playerId: string },
    callback: (response: CallbackResponse) => void,
  ) => void;
  startGame: (
    options: { randomSeed?: number; whitePlayerId?: string } | null,
    callback: (response: CallbackResponse) => void,
  ) => void; // НОВЕ
  makeMove: (
    moveData: any,
    callback: (response: CallbackResponse) => void,
  ) => void;
  sendVote: (
    data: { type: VoteType },
    callback: (response: CallbackResponse) => void,
  ) => void;
  heartbeat: (callback: (response: CallbackResponse) => void) => void;
  checkActiveSession: (
    data: { userId: string },
    callback: (response: CallbackResponse) => void,
  ) => void;
}

export interface CreateRoomData {
  name: string;
  gameType: string;
  maxPlayers: number;
  maxSpectators?: number;
  isPrivate?: boolean;
  password?: string;
  initialState: GameState;
  settings?: Partial<RoomSettings>;
  rolePermissions?: Record<string, Partial<RolePermissions>>;
  username: string;
  userId?: string; // Stable Client ID
  force?: boolean; // Force create even if in another room
}

export interface JoinRoomData {
  roomId: string;
  username: string;
  password?: string;
  asSpectator?: boolean;
  userId?: string; // Stable Client ID
  force?: boolean; // Force join even if in another room
}

export interface RejoinRoomData {
  roomId: string;
  playerId: string;
  username: string;
}

export interface CallbackResponse {
  success: boolean;
  data?: any;
  error?: {
    code: string;
    message: string;
    details?: any;
  };
}
