import { useCallback, useEffect, useRef, useState } from "react"

export interface DraggableBounds {
  /** Width of the draggable element, used to clamp within the viewport. */
  width: number
  /** Height of the draggable element, used to clamp within the viewport. */
  height: number
}

/**
 * Shared drag behaviour for floating content-script widgets.
 * Returns the current position and a mouse-down handler to attach to the drag
 * handle. Position is clamped to the viewport using the provided element size.
 */
export function useDraggable(
  initialPosition: { x: number; y: number },
  bounds: DraggableBounds
) {
  const [position, setPosition] = useState(initialPosition)
  const isDragging = useRef(false)
  const dragStart = useRef({ x: 0, y: 0 })

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging.current) return
      const newX = Math.max(
        0,
        Math.min(window.innerWidth - bounds.width, e.clientX - dragStart.current.x)
      )
      const newY = Math.max(
        0,
        Math.min(window.innerHeight - bounds.height, e.clientY - dragStart.current.y)
      )
      setPosition({ x: newX, y: newY })
    },
    [bounds.width, bounds.height]
  )

  const handleMouseUp = useCallback(() => {
    isDragging.current = false
    document.removeEventListener("mousemove", handleMouseMove)
    document.removeEventListener("mouseup", handleMouseUp)
  }, [handleMouseMove])

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      isDragging.current = true
      dragStart.current = {
        x: e.clientX - position.x,
        y: e.clientY - position.y
      }
      document.addEventListener("mousemove", handleMouseMove)
      document.addEventListener("mouseup", handleMouseUp)
    },
    [position.x, position.y, handleMouseMove, handleMouseUp]
  )

  // Clean up listeners if the component unmounts mid-drag.
  useEffect(() => {
    return () => {
      document.removeEventListener("mousemove", handleMouseMove)
      document.removeEventListener("mouseup", handleMouseUp)
    }
  }, [handleMouseMove, handleMouseUp])

  return { position, handleMouseDown }
}
