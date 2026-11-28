/** Baris hasil `print` dari API MikroTik. */
export type RosRow = Record<string, string>;

/** Balasan generik perintah API MikroTik. */
export interface RosResponse extends RosRow {
  ret?: string;
}
