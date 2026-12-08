export {};

declare global {
  interface Window {
    jarvisDesktop?: {
      readonly isDesktop: true;
      showPanel(): void;
      hidePanel(): void;
      getPanelVisibility(): Promise<boolean>;
      onPanelVisibility(callback: (visible: boolean) => void): () => void;
      setHologram(state: string, message?: string): void;
      hideHologram(): void;
      sendVoiceCommand(command: Record<string, unknown>): void;
      getVoiceStatus(): Promise<{
        active: boolean;
        lastEvent: ({ event: string; [key: string]: unknown }) | null;
      }>;
      reportVoiceStage(stage: string, details?: { event?: string; correlationId?: string; textLength?: number }): void;
      onVoiceEvent(callback: (event: { event: string; [key: string]: unknown }) => void): () => void;
    };
  }
}