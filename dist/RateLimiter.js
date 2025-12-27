import { RateLimiterMemory } from 'rate-limiter-flexible';
// Allow up to 5 events per second per IP
const rateLimiter = new RateLimiterMemory({ points: 5, duration: 1 });
export function rateLimitMiddleware(socket, next) {
    const ip = socket.handshake.address;
    rateLimiter.consume(ip)
        .then(() => next())
        .catch(() => {
        socket.emit('rate_limit', { message: 'Too many requests' });
        next(new Error('Rate limit exceeded'));
    });
}
