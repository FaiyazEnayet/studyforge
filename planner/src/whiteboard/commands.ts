import type { WhiteboardNode, WhiteboardScene } from "./scene_graph.js";

export interface SceneCommand {
  name: string;
  execute(): void;
  undo(): void;
}

export class CommandStack {
  private readonly undoStack: SceneCommand[] = [];
  private readonly redoStack: SceneCommand[] = [];

  constructor(private readonly maxHistory = 100) {}

  execute(command: SceneCommand): void {
    command.execute();
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): string | null {
    const cmd = this.undoStack.pop();
    if (!cmd) {
      return null;
    }
    cmd.undo();
    this.redoStack.push(cmd);
    return cmd.name;
  }

  redo(): string | null {
    const cmd = this.redoStack.pop();
    if (!cmd) {
      return null;
    }
    cmd.execute();
    this.undoStack.push(cmd);
    return cmd.name;
  }

  historyDepth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }
}

export function createAddNodeCommand(
  scene: WhiteboardScene,
  node: WhiteboardNode,
): SceneCommand {
  return {
    name: `add-node:${node.id}`,
    execute: () => scene.addNode(node),
    undo: () => scene.removeNode(node.id),
  };
}

export function createMoveNodeCommand(
  scene: WhiteboardScene,
  nodeId: string,
  nextX: number,
  nextY: number,
): SceneCommand {
  const existing = scene.getNode(nodeId);
  if (!existing) {
    throw new Error(`Node not found for move command: ${nodeId}`);
  }
  const prevX = existing.x;
  const prevY = existing.y;
  return {
    name: `move-node:${nodeId}`,
    execute: () => {
      scene.updateNode(nodeId, { x: nextX, y: nextY });
    },
    undo: () => {
      scene.updateNode(nodeId, { x: prevX, y: prevY });
    },
  };
}
