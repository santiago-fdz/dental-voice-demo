// Local runner for curl tests (not used on Vercel).
const http = require('http');
const handler = require('../api/voice');
const port = process.env.PORT || 8790;
http.createServer((req, res) => handler(req, res)).listen(port, () =>
  console.log(`dental vercel demo local on :${port} POST /api/voice`)
);
