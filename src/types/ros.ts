/** Balasan generik perintah API MikroTik (print/add/remove). */
export interface RosResponse {
  [key: string]: string | undefined;
  ret?: string;
}
