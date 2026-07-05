/**
 * drag.js — ZenMark 拖拽滚动模块
 * 为横向滚动容器（标签栏、域名栏、分类栏）提供鼠标/触摸拖拽滚动
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    /**
     * 为容器启用拖拽滚动
     * 使用阈值区分点击与拖拽：移动 < 5px 视为点击，>= 5px 视为拖拽
     * @param {HTMLElement} container
     */
    const enableDragScroll = (container) => {
        if (!container) return;
        let isDown = false, startX, scrollLeft, moved = false;
        const DRAG_THRESHOLD = 5; // px — 低于此值视为点击，高于视为拖拽

        container.classList.add('drag-scroll-container');

        container.addEventListener('mousedown', (e) => {
            isDown = true;
            moved = false;
            container.classList.add('dragging');
            startX = e.pageX - container.offsetLeft;
            scrollLeft = container.scrollLeft;
        });

        container.addEventListener('mouseleave', () => {
            if (isDown) { isDown = false; container.classList.remove('dragging'); }
        });

        container.addEventListener('mouseup', () => {
            isDown = false;
            container.classList.remove('dragging');
        });

        container.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const x = e.pageX - container.offsetLeft;
            const walk = x - startX;
            if (Math.abs(walk) > DRAG_THRESHOLD) {
                moved = true;
                container.scrollLeft = scrollLeft - walk;
            }
        });

        // 捕获阶段拦截点击：若已拖拽则阻止子元素点击事件
        container.addEventListener('click', (e) => {
            if (moved) {
                e.preventDefault();
                e.stopPropagation();
                moved = false;
            }
        }, true);

        container.addEventListener('touchstart', () => {}, { passive: true });
    };

    // ─── 导出 ─────────────────────────────────────────────────────────────────

    ZM.drag = { enableDragScroll };

})(window.ZM);
