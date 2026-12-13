import { createAbortController } from "./shared";

export class UiOperationRegistry {
  private readonly controllers = new Set<AbortController>();
  private closed = false;

  begin() {
    if (this.closed) return undefined;
    const controller = createAbortController();
    this.controllers.add(controller);
    return controller;
  }

  finish(controller: AbortController) {
    this.controllers.delete(controller);
  }

  close() {
    this.closed = true;
    const controllers = [...this.controllers];
    this.controllers.clear();
    for (const controller of controllers) controller.abort();
  }
}
