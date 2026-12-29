import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { errorHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import productRoutes from './routes/products.js';
import restockRoutes from './routes/restock.js';
import saleRoutes from './routes/sales.js';
import financeRoutes from './routes/finance.js';
import statsRoutes from './routes/stats.js';
import reportRoutes from './routes/reports.js';
import alertRoutes from './routes/alerts.js';
import cronRoutes from './routes/cron.js';
import feedbackRoutes from './routes/feedback.js';
import aiRoutes from './routes/ai.js';

export const app = express();

app.set('trust proxy', 1);
app.use(helmet());

const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (process.env.NODE_ENV !== 'production') return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('Origin tidak diizinkan oleh CORS.'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '1mb' }));

if (process.env.NODE_ENV !== 'test') {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });
}

app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    skip: () => process.env.NODE_ENV === 'test',
    message: { error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.' },
  })
);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/restock', restockRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api', financeRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api', alertRoutes);
app.use('/api/cron', cronRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/ai', aiRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
});

app.use(errorHandler);
