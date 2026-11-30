export {};

declare global {
  interface Window {
    jarvisDesktop?: {
      readonly isDesktop: true;
      showPanel(): void;
      hidePanel(): void;
      setHologram(state: string, message?: string): void;
      hideHologram(): void;
    };
  }
}