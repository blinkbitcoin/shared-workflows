export interface Service {
  offset: number;
  env: string;
  what: string;
}
export interface PortTable {
  base?: number;
  services?: Record<string, Service>;
  apiPath?: string;
}
export type Ports = { base: number; metro: number; mockApi: number; webPreview: number } & Record<string, number>;

export class PortError extends Error {}
export const BASE_VAR: string;
export const BASE_DEFAULT: number;
export const SERVICES: Record<string, Service>;
export function mockApiUrl(port: number, apiPath?: string): string;
export function portFrom(name: string, value: string | undefined, fallback: number): number;
export function baseFrom(env: Record<string, string | undefined>, fallback?: number): number;
export const WORKTREE_BASE_FIRST: number;
export const WORKTREE_BASE_STEP: number;
export const WORKTREE_BASE_SLOTS: number;
export function worktreeBase(root: string): number;
export function defaultBase(env: Record<string, string | undefined>, table?: PortTable, root?: string): number;
export function resolvePorts(env: Record<string, string | undefined>, table?: PortTable, root?: string): Ports;
export function envLines(env: Record<string, string | undefined>, table?: PortTable, root?: string): string[];
export function tableLines(env: Record<string, string | undefined>, table?: PortTable, root?: string): string[];
