// Dev server on :3000. /api is proxied to the CyberKaaval backend (default http://127.0.0.1:8000).
// Set API_PROXY to point at another backend, or VITE_API_URL at build time to call one directly.
export default {
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    proxy: { '/api': process.env.API_PROXY || 'http://127.0.0.1:8000' },
  },
}
