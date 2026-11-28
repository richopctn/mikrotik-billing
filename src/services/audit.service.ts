import { prisma } from '../lib/prisma';

export interface AuditInput {
  action: string;
  entity: string;
  entityId?: number;
  actor: string;
  detail?: string;
  customerId?: number;
}

export async function logAudit(input: AuditInput): Promise<void> {
  await prisma.auditLog.create({
    data: {
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      actor: input.actor,
      detail: input.detail?.slice(0, 500),
      customerId: input.customerId,
    },
  });
}
