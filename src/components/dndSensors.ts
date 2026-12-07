import { PointerSensor, type PointerSensorOptions } from '@dnd-kit/core';
import type { PointerEvent } from 'react';

/**
 * 터치 입력을 제외한 PointerSensor.
 * pointerdown 이 touchstart 보다 먼저 발생하므로, 제외하지 않으면 TouchSensor(길게 누르기)가 동작하지 않고
 * 목록을 스크롤하려는 손짓이 드래그로 처리된다.
 */
export class MousePenSensor extends PointerSensor {
  static activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent: event }: PointerEvent, { onActivation }: PointerSensorOptions) => {
        if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0) return false;
        onActivation?.({ event });
        return true;
      },
    },
  ];
}
