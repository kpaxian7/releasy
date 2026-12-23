import { useRef, type MouseEvent } from "react";

/**
 * 点遮罩关闭弹窗:只有按下与抬起都在遮罩本身上才算「点了遮罩」。
 * 浏览器把 click 派发到按下与抬起位置的共同祖先——在弹窗里按下(如拖选输入框文字)、
 * 挪到遮罩上松手时,click 的目标正是遮罩,单看 onClick 会误关弹窗。
 * 返回值直接展开到遮罩元素上:<div className="modal-overlay" {...backdrop}>。
 */
export function useBackdropDismiss(onDismiss: () => void) {
  const pressedOnBackdrop = useRef(false);
  return {
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      pressedOnBackdrop.current = event.target === event.currentTarget;
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const fromBackdrop = pressedOnBackdrop.current && event.target === event.currentTarget;
      pressedOnBackdrop.current = false;
      if (fromBackdrop) onDismiss();
    }
  };
}
