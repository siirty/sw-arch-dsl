export interface Participant {
  id: string;
}

export function submit(value: string): boolean {
  return value.length > 0;
}

function internalHelper(): void {
  submit("");
}