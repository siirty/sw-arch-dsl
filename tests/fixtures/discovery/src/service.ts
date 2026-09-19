export interface Repository {
  save(value: string): boolean;
}

export type Result = { saved: boolean };
export enum Status { Ready, Done }

export class Base {
  run(value: string): boolean { return value.length > 0; }
}

export class Service extends Base implements Repository {
  save(value: string): boolean;
  save(value: number): boolean;
  save(value: string | number): boolean { return this.run(String(value)); }
}

export function create(service: Service, value: string): Result {
  return { saved: service.save(value) };
}

function internal(): void {}
internal();
