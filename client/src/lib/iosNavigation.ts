import { getActiveStackController, requestAppBack, type StackBackController } from './router';

type NativeEdge = NonNullable<StackBackController['onNativeEdge']>;
let shellEdge: NativeEdge | undefined;
let lastSwipe = -Infinity;

export function registerShellEdge(handler: NativeEdge) {
  shellEdge = handler;
  return () => {
    if (shellEdge === handler) shellEdge = undefined;
  };
}

export function markSwipeBack() {
  lastSwipe = performance.now();
}

export function legacyIosBack(): boolean {
  return performance.now() - lastSwipe < 350 || requestAppBack('system');
}

export function iosBack(leave?: () => void): boolean {
  if (!leave) return requestAppBack('ui');
  leave();
  return true;
}

/** Старые версии оболочки iOS передают прогресс жеста напрямую. */
export const edgeBack: NativeEdge = (phase, progress, velocity = 0) => {
  const stack = getActiveStackController();
  const handler = stack ? stack.onNativeEdge : shellEdge;
  return handler?.(phase, progress, velocity) ?? false;
};
