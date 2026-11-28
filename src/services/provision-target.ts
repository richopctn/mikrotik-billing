import type { Customer, Plan, RouterDevice } from '@prisma/client';
import { env } from '../config/env';
import type { ProvisionTarget } from '../mikrotik/provisioner';

export function buildProvisionTarget(
  customer: Customer,
  plan: Plan | null,
  router: RouterDevice,
): ProvisionTarget {
  return {
    code: customer.code,
    name: customer.name,
    ipAddress: customer.ipAddress,
    queueName: customer.queueName,
    activeList: router.activeList,
    expiredList: router.expiredList,
    queuePrefix: router.queuePrefix,
    maxLimit: plan?.maxLimit || env.QUEUE_MAX_LIMIT,
    burstLimit: plan?.burstLimit,
    burstThreshold: plan?.burstThreshold,
    burstTime: plan?.burstTime,
  };
}
