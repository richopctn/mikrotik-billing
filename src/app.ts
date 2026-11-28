import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { env } from './config/env';
import { notFoundHandler, errorHandler } from './middleware/error';
import apiRoutes from './routes';

fs.mkdirSync(path.resolve(env.UPLOAD_DIR), { recursive: true });

const app = express();
app.disable('x-powered-by');

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR)));

app.use('/api', apiRoutes);
app.use(express.static(path.resolve(process.cwd(), 'public')));

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
