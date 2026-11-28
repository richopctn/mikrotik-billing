type Meta = Record<string, unknown> | string | number | undefined;

const stamp = () => new Date().toISOString();

export const logger = {
  info(message: string, meta?: Meta) {
    console.log(`[${stamp()}] INFO  ${message}`, meta ?? '');
  },
  warn(message: string, meta?: Meta) {
    console.warn(`[${stamp()}] WARN  ${message}`, meta ?? '');
  },
  error(message: string, meta?: Meta) {
    console.error(`[${stamp()}] ERROR ${message}`, meta ?? '');
  },
};
