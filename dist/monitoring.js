export function startMonitoring(io) {
    setInterval(() => {
        const mem = process.memoryUsage();
        const stats = {
            rss: Math.round(mem.rss / 1024 / 1024) + 'MB',
            heapTotal: Math.round(mem.heapTotal / 1024 / 1024) + 'MB',
            heapUsed: Math.round(mem.heapUsed / 1024 / 1024) + 'MB',
            connections: io.sockets.sockets.size,
            rooms: io.of('/').adapter.rooms.size
        };
        console.log('Server metrics:', stats);
    }, 30000);
}
