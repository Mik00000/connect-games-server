import { RateLimiterMemory } from "rate-limiter-flexible"
import type { Socket } from "socket.io"

// Менш агресивні ліміти для різних типів операцій
const rateLimiters = {
  // Загальні операції - 20 запитів на секунду (збільшено з 10)
  general: new RateLimiterMemory({
    points: 20,
    duration: 1,
  }),

  // Чат - 8 повідомлень на секунду (збільшено з 5)
  chat: new RateLimiterMemory({
    points: 8,
    duration: 1,
  }),

  // Ігрові ходи - 10 ходів на секунду (збільш��но з 3)
  gameMove: new RateLimiterMemory({
    points: 10,
    duration: 1,
  }),

  // Створення/приєднання до кімнат - 5 операцій на секунду (збільшено з 2)
  roomOperations: new RateLimiterMemory({
    points: 5,
    duration: 1,
  }),

  // Оновлення даних гравця - 15 операцій на секунду
  playerData: new RateLimiterMemory({
    points: 15,
    duration: 1,
  }),
}

export function createRateLimitMiddleware(type: keyof typeof rateLimiters = "general") {
  const limiter = rateLimiters[type]

  return async (socket: Socket, next: (err?: Error) => void) => {
    const ip = socket.handshake.address

    try {
      await limiter.consume(ip)
      next()
    } catch (rejRes:any) {
      const secs = Math.round(rejRes.msBeforeNext / 1000) || 1

      socket.emit("rateLimited", {
        message: `Too many requests. Try again in ${secs} seconds.`,
        retryAfter: secs,
      })

      next(new Error("Rate limit exceeded"))
    }
  }
}

export function createEventRateLimiter(type: keyof typeof rateLimiters = "general") {
  const limiter = rateLimiters[type]

  return async (socket: Socket): Promise<boolean> => {
    const ip = socket.handshake.address

    try {
      await limiter.consume(ip)
      return true
    } catch (rejRes:any) {
      const secs = Math.round(rejRes.msBeforeNext / 1000) || 1

      socket.emit("rateLimited", {
        message: `Too many requests. Try again in ${secs} seconds.`,
        retryAfter: secs,
      })

      return false
    }
  }
}

// Клієнтський debounce helper для експорту
export const createDebounce = <T extends (...args: any[]) => any>(func: T, delay: number) => {
  let timeoutId: NodeJS.Timeout
  return (...args: Parameters<T>) => {
    clearTimeout(timeoutId)
    timeoutId = setTimeout(() => func(...args), delay)
  }
}
