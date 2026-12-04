const { getDefaultConfig } = require('expo/metro-config');
const serveStatic = require('serve-static');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
const baseMiddleware = config.server.enhanceMiddleware;
const prefix = '/daymark-preview/';
const assets = serveStatic(path.join(__dirname, 'dist'), {
  fallthrough: false,
  setHeaders: res => res.setHeader('Cache-Control', 'no-store'),
});
config.server.enhanceMiddleware = (metro, server) => {
  const next = baseMiddleware ? baseMiddleware(metro, server) : metro;
  return (req, res, done) => {
    if (!req.url.startsWith(prefix)) return next(req, res, done);
    req.url = req.url.slice(prefix.length - 1);
    assets(req, res, error => {
      res.statusCode = error?.statusCode || 404;
      res.end();
    });
  };
};
module.exports = config;
