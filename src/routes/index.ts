import { Router } from 'express';
import auditRoutes from './audit.routes';
import authRoutes from './auth.routes';
import backupRoutes from './backup.routes';
import customerRoutes from './customer.routes';
import dashboardRoutes from './dashboard.routes';
import paymentRoutes from './payment.routes';
import planRoutes from './plan.routes';
import publicRoutes from './public.routes';
import routerRoutes from './router.routes';
import trafficRoutes from './traffic.routes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/public', publicRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/routers', routerRoutes);
router.use('/traffic', trafficRoutes);
router.use('/plans', planRoutes);
router.use('/customers', customerRoutes);
router.use('/payments', paymentRoutes);
router.use('/audit-logs', auditRoutes);
router.use('/backup', backupRoutes);

export default router;
