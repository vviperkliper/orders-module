import { act, render, screen } from '@testing-library/react';
import { Countdown } from './ui';

describe('Countdown', () => {
  afterEach(() => vi.useRealTimers());

  it('counts down on the server clock, not the browser clock', () => {
    vi.useFakeTimers();
    // Browser clock is 5 minutes AHEAD of the server
    vi.setSystemTime(new Date('2026-12-03T12:05:00Z'));
    render(
      <Countdown
        serverTime="2026-12-03T12:00:00Z"
        expiresAt="2026-12-03T12:10:00Z"
        receivedAt={Date.now()}
      />,
    );
    // 10 minutes left per server, although the browser would think only 5
    expect(screen.getByText('10:00 left to pay')).toBeTruthy();

    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.getByText('08:59 left to pay')).toBeTruthy();
  });

  it('reports the closed window and notifies once it elapses', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T12:09:59Z'));
    const onElapsed = vi.fn();
    render(
      <Countdown
        serverTime="2026-12-03T12:09:59Z"
        expiresAt="2026-12-03T12:10:00Z"
        receivedAt={Date.now()}
        onElapsed={onElapsed}
      />,
    );
    act(() => vi.advanceTimersByTime(1_500));
    expect(screen.getByText('Payment window closed')).toBeTruthy();
    expect(onElapsed).toHaveBeenCalledTimes(1);
  });
});
