/**
 * theme.js — ZenMark 主题与视图切换模块
 * 包含：深色/浅色/跟随系统主题切换、网格/列表视图切换
 */

window.ZM = window.ZM || {};

(function (ZM) {
    'use strict';

    const GLASS_DENSITY_KEY = 'zenmark-glass-density';

    const clampGlassDensity = (value) => {
        const number = Number.parseInt(value, 10);
        if (!Number.isFinite(number)) return 50;
        return Math.max(0, Math.min(100, number));
    };

    const applyGlassDensity = (value) => {
        const density = clampGlassDensity(value);
        const ratio = density / 100;
        const root = document.documentElement;
        const lightAlpha = 0.50 - ratio * 0.30;
        const lightSoftAlpha = 0.34 - ratio * 0.25;
        const lightShadeAlpha = 0.160 - ratio * 0.105;
        const darkAlpha = 0.48 - ratio * 0.30;
        const darkSoftAlpha = 0.36 - ratio * 0.27;
        const darkShadeAlpha = 0.22 - ratio * 0.15;
        const lightBorderAlpha = 0.64 - ratio * 0.36;
        const darkBorderAlpha = 0.58 - ratio * 0.34;
        const highlightAlpha = 0;
        const sheenAlpha = 0;
        const edgeAlpha = 0.48 - ratio * 0.20;
        const specularAlpha = 0;
        const edgeShadowAlpha = 0.140 - ratio * 0.080;
        const surfaceShadowLightAlpha = 0.160 - ratio * 0.060;
        const surfaceShadowDarkAlpha = 0.32 - ratio * 0.08;
        const shadowAlpha = 0.180 - ratio * 0.100;
        const hoverBoost = 0.075 - ratio * 0.035;
        const blur = Math.round(38 - ratio * 18);
        const saturate = 1.44 - ratio * 0.10;
        const desktopRatio = 1 - ratio;
        const desktopLightAlpha = 0.50 - desktopRatio * 0.30;
        const desktopLightSoftAlpha = 0.34 - desktopRatio * 0.25;
        const desktopLightShadeAlpha = 0.160 - desktopRatio * 0.105;
        const desktopDarkAlpha = 0.48 - desktopRatio * 0.30;
        const desktopDarkSoftAlpha = 0.36 - desktopRatio * 0.27;
        const desktopDarkShadeAlpha = 0.22 - desktopRatio * 0.15;
        const desktopLightBorderAlpha = 0.64 - desktopRatio * 0.36;
        const desktopDarkBorderAlpha = 0.58 - desktopRatio * 0.34;
        const desktopHighlightAlpha = 0;
        const desktopSheenAlpha = 0;
        const desktopEdgeAlpha = 0.48 - desktopRatio * 0.20;
        const desktopSpecularAlpha = 0;
        const desktopEdgeShadowAlpha = 0.140 - desktopRatio * 0.080;
        const desktopSurfaceShadowLightAlpha = 0.160 - desktopRatio * 0.060;
        const desktopSurfaceShadowDarkAlpha = 0.32 - desktopRatio * 0.08;
        const desktopShadowAlpha = 0.180 - desktopRatio * 0.100;
        const desktopHoverBoost = 0.075 - desktopRatio * 0.035;
        const desktopBlur = Math.round(38 - desktopRatio * 18);
        const desktopSaturate = 1.44 - desktopRatio * 0.10;

        root.style.setProperty('--glass-light-bg', `rgba(244,247,250,${lightAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-light-bg-soft', `rgba(112,124,138,${lightSoftAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-light-shade', `rgba(55,65,81,${lightShadeAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-light-hover', `rgba(255,255,255,${Math.min(lightAlpha + hoverBoost, 0.72).toFixed(3)})`);
        root.style.setProperty('--glass-dark-bg', `rgba(26,31,39,${darkAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-dark-bg-soft', `rgba(118,130,145,${darkSoftAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-dark-shade', `rgba(2,6,23,${darkShadeAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-dark-hover', `rgba(48,55,66,${Math.min(darkAlpha + hoverBoost, 0.68).toFixed(3)})`);
        root.style.setProperty('--glass-border-light', `rgba(255,255,255,${lightBorderAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-border-dark', `rgba(255,255,255,${darkBorderAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-highlight', `rgba(255,255,255,${highlightAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-sheen-top', `rgba(255,255,255,${sheenAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-sheen-edge', `rgba(255,255,255,${edgeAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-specular', `rgba(255,255,255,${specularAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-edge-shadow', `rgba(15,23,42,${edgeShadowAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-surface-shadow-light', `rgba(15,23,42,${surfaceShadowLightAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-surface-shadow-dark', `rgba(0,0,0,${surfaceShadowDarkAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-inner-shadow', `rgba(15,23,42,${shadowAlpha.toFixed(3)})`);
        root.style.setProperty('--glass-blur', `${blur}px`);
        root.style.setProperty('--glass-saturate', saturate.toFixed(2));
        root.style.setProperty('--desktop-glass-light-bg', `rgba(244,247,250,${desktopLightAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-light-bg-soft', `rgba(112,124,138,${desktopLightSoftAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-light-shade', `rgba(55,65,81,${desktopLightShadeAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-light-hover', `rgba(255,255,255,${Math.min(desktopLightAlpha + desktopHoverBoost, 0.72).toFixed(3)})`);
        root.style.setProperty('--desktop-glass-dark-bg', `rgba(26,31,39,${desktopDarkAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-dark-bg-soft', `rgba(118,130,145,${desktopDarkSoftAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-dark-shade', `rgba(2,6,23,${desktopDarkShadeAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-dark-hover', `rgba(48,55,66,${Math.min(desktopDarkAlpha + desktopHoverBoost, 0.68).toFixed(3)})`);
        root.style.setProperty('--desktop-glass-border-light', `rgba(255,255,255,${desktopLightBorderAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-border-dark', `rgba(255,255,255,${desktopDarkBorderAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-highlight', `rgba(255,255,255,${desktopHighlightAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-sheen-top', `rgba(255,255,255,${desktopSheenAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-sheen-edge', `rgba(255,255,255,${desktopEdgeAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-specular', `rgba(255,255,255,${desktopSpecularAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-edge-shadow', `rgba(15,23,42,${desktopEdgeShadowAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-surface-shadow-light', `rgba(15,23,42,${desktopSurfaceShadowLightAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-surface-shadow-dark', `rgba(0,0,0,${desktopSurfaceShadowDarkAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-inner-shadow', `rgba(15,23,42,${desktopShadowAlpha.toFixed(3)})`);
        root.style.setProperty('--desktop-glass-blur', `${desktopBlur}px`);
        root.style.setProperty('--desktop-glass-saturate', desktopSaturate.toFixed(2));
        root.dataset.glassDensity = String(density);

        document.querySelectorAll('[data-glass-density-range]').forEach((input) => {
            if (input.value !== String(density)) input.value = String(density);
        });
    };

    const initGlassDensityPopover = () => {
        const popover = document.getElementById('glassDensityPopover');
        const range = document.getElementById('glassDensityRange');
        const triggers = Array.from(document.querySelectorAll('[data-glass-density-trigger]'));
        if (!popover || !range || triggers.length === 0) return;

        let pressTimer = null;
        let activeTrigger = null;
        let suppressNextClick = false;
        let pressStartX = 0;
        let pressStartY = 0;
        const dragCancelDistance = 8;

        const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

        const positionPopover = (trigger) => {
            const rect = trigger.getBoundingClientRect();
            const popoverWidth = popover.offsetWidth || 184;
            const popoverHeight = popover.offsetHeight || 92;
            const left = clamp(rect.left, 8, window.innerWidth - popoverWidth - 8);
            let top = rect.bottom + 10;
            if (top + popoverHeight > window.innerHeight - 8) {
                top = Math.max(8, rect.top - popoverHeight - 10);
            }
            popover.style.left = `${Math.round(left)}px`;
            popover.style.top = `${Math.round(top)}px`;
        };

        const closePopover = () => {
            popover.classList.add('hidden');
            activeTrigger?.classList.remove('is-density-pressing');
            activeTrigger = null;
        };

        const openPopover = (trigger) => {
            activeTrigger?.classList.remove('is-density-pressing');
            activeTrigger = trigger;
            trigger.classList.add('is-density-pressing');
            popover.classList.remove('hidden');
            positionPopover(trigger);
            range.focus({ preventScroll: true });
        };

        const clearPressTimer = () => {
            if (pressTimer) {
                window.clearTimeout(pressTimer);
                pressTimer = null;
            }
            if (popover.classList.contains('hidden')) {
                activeTrigger?.classList.remove('is-density-pressing');
                activeTrigger = null;
            }
        };

        triggers.forEach((trigger) => {
            trigger.draggable = false;
            trigger.querySelectorAll('img').forEach((image) => {
                image.draggable = false;
                image.addEventListener('dragstart', (event) => event.preventDefault());
            });
            trigger.addEventListener('dragstart', (event) => event.preventDefault());
            trigger.addEventListener('pointerdown', (event) => {
                if (event.pointerType === 'mouse' && event.button !== 0) return;
                clearPressTimer();
                pressStartX = event.clientX;
                pressStartY = event.clientY;
                activeTrigger = trigger;
                trigger.classList.add('is-density-pressing');
                pressTimer = window.setTimeout(() => {
                    pressTimer = null;
                    suppressNextClick = true;
                    openPopover(trigger);
                }, 520);
            });
            trigger.addEventListener('pointermove', (event) => {
                if (!pressTimer) return;
                const moved = Math.hypot(event.clientX - pressStartX, event.clientY - pressStartY);
                if (moved > dragCancelDistance) clearPressTimer();
            });
            trigger.addEventListener('pointerup', clearPressTimer);
            trigger.addEventListener('pointercancel', clearPressTimer);
            trigger.addEventListener('pointerleave', clearPressTimer);
            trigger.addEventListener('click', (event) => {
                if (!suppressNextClick) return;
                event.preventDefault();
                event.stopPropagation();
                suppressNextClick = false;
            });
            trigger.addEventListener('contextmenu', (event) => {
                if (pressTimer || !popover.classList.contains('hidden')) event.preventDefault();
            });
            trigger.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                openPopover(trigger);
            });
        });

        document.addEventListener('pointerdown', (event) => {
            if (popover.classList.contains('hidden')) return;
            if (popover.contains(event.target) || event.target.closest('[data-glass-density-trigger]')) return;
            closePopover();
        }, true);
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closePopover();
        });
        window.addEventListener('resize', () => {
            if (activeTrigger && !popover.classList.contains('hidden')) positionPopover(activeTrigger);
        });
        window.addEventListener('scroll', () => {
            if (activeTrigger && !popover.classList.contains('hidden')) positionPopover(activeTrigger);
        }, true);
    };

    const initGlassDensity = () => {
        const saved = clampGlassDensity(localStorage.getItem(GLASS_DENSITY_KEY) || '50');
        const ranges = [
            document.getElementById('glassDensityRange'),
            document.getElementById('glassDensityRangeMobile')
        ].filter(Boolean);

        ranges.forEach((range) => {
            range.dataset.glassDensityRange = '1';
            range.value = String(saved);
            range.addEventListener('input', () => {
                const next = clampGlassDensity(range.value);
                localStorage.setItem(GLASS_DENSITY_KEY, String(next));
                applyGlassDensity(next);
            });
        });
        applyGlassDensity(saved);
        initGlassDensityPopover();
    };

    // ─── 主题管理 ─────────────────────────────────────────────────────────────

    const applyTheme = (mode) => {
        ZM.filter?.suspendFilterAutoCollapse?.(650);
        const isDark = mode === 'system'
            ? window.matchMedia('(prefers-color-scheme: dark)').matches
            : mode === 'dark';
        document.documentElement.classList.toggle('dark', isDark);
        document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
            meta.setAttribute('content', isDark ? '#1a1b1e' : '#FFFFFF');
        });
        requestAnimationFrame(() => ZM.filter?.syncFilterPanelState?.());
    };

    const updateThemeButtons = (activeTheme) => {
        const themeSwitcher = document.getElementById('themeSwitcher');
        if (!themeSwitcher) return;
        themeSwitcher.querySelectorAll('[data-theme]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.theme === activeTheme);
        });
        const mobileThemeIcon = document.getElementById('mobileThemeIcon');
        if (mobileThemeIcon) {
            const isDark = activeTheme === 'dark';
            mobileThemeIcon.style.background = isDark ? 'currentColor' : 'transparent';
        }
    };

    const initTheme = () => {
        const saved = localStorage.getItem('zenmark-theme') || 'system';
        initGlassDensity();
        applyTheme(saved);
        updateThemeButtons(saved);

        const themeSwitcher = document.getElementById('themeSwitcher');
        if (themeSwitcher) {
            themeSwitcher.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-theme]');
                if (!btn) return;
                const theme = btn.dataset.theme || 'light';
                localStorage.setItem('zenmark-theme', theme);
                applyTheme(theme);
                updateThemeButtons(theme);
            });
        }

        const mobileThemeToggle = document.getElementById('mobileThemeToggle');
        if (mobileThemeToggle) {
            mobileThemeToggle.addEventListener('click', () => {
                const current = localStorage.getItem('zenmark-theme') || 'light';
                const next = current === 'dark' ? 'light' : 'dark';
                localStorage.setItem('zenmark-theme', next);
                applyTheme(next);
                updateThemeButtons(next);
            });
        }

        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const handleSystemThemeChange = () => {
            if ((localStorage.getItem('zenmark-theme') || 'system') === 'system') applyTheme('system');
        };
        if (typeof mediaQuery.addEventListener === 'function') {
            mediaQuery.addEventListener('change', handleSystemThemeChange);
        } else if (typeof mediaQuery.addListener === 'function') {
            mediaQuery.addListener(handleSystemThemeChange);
        }
    };

    // ─── 视图切换 ─────────────────────────────────────────────────────────────

    const VIEW_MODES = ['grid', 'list', 'desktop'];
    const normalizeView = (view) => VIEW_MODES.includes(view) ? view : 'grid';
    let _currentView = normalizeView(localStorage.getItem('zenmark-view') || 'grid');
    let _gridEl = null;
    let _listEl = null;
    let _desktopEl = null;

    const applyView = (view) => {
        view = normalizeView(view);
        _currentView = view;
        localStorage.setItem('zenmark-view', view);
        const isGrid = view === 'grid';
        const isList = view === 'list';
        const isDesktop = view === 'desktop';
        if (_gridEl) _gridEl.classList.toggle('hidden', !isGrid);
        if (_listEl) _listEl.classList.toggle('hidden', !isList);
        if (_desktopEl) _desktopEl.classList.toggle('hidden', !isDesktop);
        document.body.classList.toggle('desktop-view-active', isDesktop);
        if (!isDesktop) document.body.classList.remove('desktop-immersive-active');

        const viewToggle = document.getElementById('viewToggle');
        if (viewToggle) {
            viewToggle.querySelectorAll('[data-view]').forEach((btn) => {
                btn.classList.toggle('active', btn.dataset.view === view);
            });
        }

        const mobileViewToggle = document.getElementById('mobileViewToggle');
        const mobileViewIcon = document.getElementById('mobileViewIcon');
        if (mobileViewToggle && mobileViewIcon) {
            const iconMap = { grid: 'fas fa-th-large text-xs', list: 'fas fa-list text-xs', desktop: 'fas fa-table text-xs' };
            const labelMap = { grid: '卡片视图', list: '列表视图', desktop: '桌面模式' };
            mobileViewIcon.className = iconMap[view] || iconMap.grid;
            mobileViewToggle.dataset.view = view;
            const text = mobileViewToggle.querySelector('span');
            if (text) text.textContent = labelMap[view] || '切换视图';
        }

        ZM.render.render();
        if (typeof ZM.onViewChanged === 'function') ZM.onViewChanged(view);
    };

    const initView = (gridEl, listEl, desktopEl) => {
        _gridEl = gridEl;
        _listEl = listEl;
        _desktopEl = desktopEl;

        const viewToggle = document.getElementById('viewToggle');
        if (viewToggle) {
            viewToggle.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-view]');
                if (btn) applyView(btn.dataset.view);
            });
        }

        const mobileViewToggle = document.getElementById('mobileViewToggle');
        if (mobileViewToggle) {
            mobileViewToggle.addEventListener('click', () => {
                const currentIndex = VIEW_MODES.indexOf(_currentView);
                const next = VIEW_MODES[(currentIndex + 1) % VIEW_MODES.length] || 'grid';
                applyView(next);
            });
        }

        applyView(_currentView);
    };
    // ─── 公开 API ─────────────────────────────────────────────────────────────

    ZM.theme = {
        initTheme,
        initView,
        applyView,
        applyGlassDensity,
        get currentView() { return _currentView; }
    };

})(window.ZM);
