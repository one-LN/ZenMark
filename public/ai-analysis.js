// AI 标签相似度分析功能 — v202605024b
// 这个文件需要被包含在 index.html 中，并且在 app.js 之后加载

(function() {
    'use strict';
    window.__zenmarkAiAnalysisLoaded = true;

    let aiSuggestions = [];

    // 安全获取 app.js 暴露到 window 上的工具函数
    function getRequestJson() {
        if (typeof window.requestJson !== 'function') {
            console.error('[AI分析] window.requestJson 未定义，请确保 app.js 已加载');
            return null;
        }
        return window.requestJson;
    }

    function getEscapeHtml() {
        if (typeof window.escapeHtml !== 'function') {
            return function(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); };
        }
        return window.escapeHtml;
    }

    // 等待 DOM 和主 app.js 的函数加载完成
    function initAIAnalysis() {
        const requestJson = getRequestJson();
        const escapeHtml = getEscapeHtml();

        if (!requestJson) {
            console.error('[AI分析] requestJson 不可用，初始化失败');
            return;
        }

        const aiAnalyzeBtn = document.getElementById('aiAnalyzeBtn');
        const aiAnalyzeStatus = document.getElementById('aiAnalyzeStatus');
        const aiAnalyzePhase = document.getElementById('aiAnalyzePhase');
        const aiAnalyzeProgress = document.getElementById('aiAnalyzeProgress');
        const aiAnalyzeProgressBar = document.getElementById('aiAnalyzeProgressBar');
        const aiAnalyzeDetail = document.getElementById('aiAnalyzeDetail');
        const aiAnalysisResults = document.getElementById('aiAnalysisResults');
        const aiSuggestionsList = document.getElementById('aiSuggestionsList');
        const acceptAllBtn = document.getElementById('acceptAllBtn');
        const dismissAllBtn = document.getElementById('dismissAllBtn');

        if (!aiAnalyzeBtn) {
            console.warn('AI分析：找不到 aiAnalyzeBtn 元素');
            return;
        }

        function setAnalysisStatus(phase, progress, detail) {
            const percent = Math.max(0, Math.min(100, progress || 0));
            if (aiAnalyzePhase) aiAnalyzePhase.textContent = phase;
            if (aiAnalyzeProgress) aiAnalyzeProgress.textContent = percent + '%';
            if (aiAnalyzeProgressBar) aiAnalyzeProgressBar.style.width = percent + '%';
            if (aiAnalyzeDetail) aiAnalyzeDetail.textContent = detail || '';
        }
        
        // 开始 AI 分析
        async function startAiAnalysis() {
            if (!aiAnalyzeBtn || !aiAnalyzeStatus || !aiAnalysisResults) return;
            
            aiAnalyzeBtn.disabled = true;
            aiAnalyzeBtn.classList.add('opacity-50');
            aiAnalyzeStatus.classList.remove('hidden');
            aiAnalysisResults.classList.add('hidden');
            setAnalysisStatus('收集标签', 15, '正在读取当前书签库中的标签集合...');
            
            try {
                if (window.showToast) {
                    window.showToast('正在分析标签相似度，请稍候...', 'info');
                }
                setAnalysisStatus('AI 比对中', 55, '正在识别语义相近、大小写差异或命名重复的标签...');
                
                const data = await requestJson('/api/synonyms/analyze', {
                    method: 'POST'
                });
                
                if (data?.success) {
                    aiSuggestions = data.suggestions || [];
                    setAnalysisStatus('生成建议', 90, '正在整理可采纳的合并建议...');
                    
                    if (aiSuggestions.length === 0) {
                        if (window.showToast) {
                            window.showToast(data.message || '暂无发现需要合并的相似标签', 'info');
                        }
                        aiAnalysisResults.classList.add('hidden');
                    } else {
                        if (window.showToast) {
                            window.showToast('发现 ' + aiSuggestions.length + ' 组相似标签', 'success');
                        }
                        renderAISuggestions();
                        aiAnalysisResults.classList.remove('hidden');
                    }
                    setAnalysisStatus('分析完成', 100, '已完成标签相似度分析');
                } else {
                    if (window.showToast) {
                        window.showToast(data?.error || '分析失败', 'error');
                    }
                }
            } catch (error) {
                console.error('AI Analysis Error:', error);
                if (window.showToast) {
                    window.showToast(error.message || '分析失败', 'error');
                }
            } finally {
                aiAnalyzeBtn.disabled = false;
                aiAnalyzeBtn.classList.remove('opacity-50');
                aiAnalyzeStatus.classList.add('hidden');
            }
        }
        
        // 渲染 AI 建议列表
        function renderAISuggestions() {
            if (!aiSuggestionsList) return;
            
            if (aiSuggestions.length === 0) {
                aiSuggestionsList.innerHTML = '<div class="text-center py-4 opacity-40 text-xs">暂无建议</div>';
                return;
            }
            
            let html = '';
            for (let i = 0; i < aiSuggestions.length; i++) {
                const s = aiSuggestions[i];
                const from = (window.escapeHtml || escapeHtml).call(null, s.from);
                const to = (window.escapeHtml || escapeHtml).call(null, s.to);
                const reason = (window.escapeHtml || escapeHtml).call(null, s.reason || '语义相似');
                
                html += '<div class="flex items-center gap-2 p-2.5 rounded-lg bg-black/5 dark:bg-white/5 text-sm" data-index="' + i + '">';
                html += '<div class="flex-1 min-w-0">';
                html += '<div class="flex items-center gap-2 mb-1">';
                html += '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 text-xs font-medium">' + from + '</span>';
                html += '<i class="fas fa-arrow-right text-xs opacity-30"></i>';
                html += '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-xs font-medium">' + to + '</span>';
                html += '</div>';
                html += '<div class="text-xs opacity-40">' + reason + '</div>';
                html += '</div>';
                html += '<div class="flex gap-1.5 flex-shrink-0">';
                html += '<button class="accept-suggestion px-2 py-1 rounded-md text-xs font-medium bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20 transition-colors" data-index="' + i + '">';
                html += '<i class="fas fa-check text-xs"></i>';
                html += '</button>';
                html += '<button class="dismiss-suggestion px-2 py-1 rounded-md text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors" data-index="' + i + '">';
                html += '<i class="fas fa-times text-xs"></i>';
                html += '</button>';
                html += '</div></div>';
            }
            
            aiSuggestionsList.innerHTML = html;
            
            // 绑定采纳按钮
            aiSuggestionsList.querySelectorAll('.accept-suggestion').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const idx = parseInt(btn.dataset.index);
                    await acceptSuggestion(idx);
                });
            });
            
            // 绑定忽略按钮
            aiSuggestionsList.querySelectorAll('.dismiss-suggestion').forEach(btn => {
                btn.addEventListener('click', () => {
                    const idx = parseInt(btn.dataset.index);
                    dismissSuggestion(idx);
                });
            });
        }
        
        // 采纳建议
        async function acceptSuggestion(idx) {
            if (idx < 0 || idx >= aiSuggestions.length) return;
            const suggestion = aiSuggestions[idx];
            
            try {
                const result = await requestJson('/api/synonyms', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tag: suggestion.from, standard: suggestion.to })
                });
                
                if (result?.success) {
                    // 更新全局 synonymData（如果在主 app.js 中定义了）
                    if (window.synonymData) {
                        window.synonymData = result.synonyms;
                    }
                    
                    // 重新渲染同义词列表（如果在主 app.js 中定义了）
                    if (typeof renderSynonymList === 'function') {
                        const grouped = {};
                        for (const [tag, standard] of Object.entries(result.synonyms)) {
                            if (!grouped[standard]) grouped[standard] = [];
                            grouped[standard].push(tag);
                        }
                        renderSynonymList(grouped);
                    }
                    
                    aiSuggestions.splice(idx, 1);
                    renderAISuggestions();
                    
                    if (window.showToast) {
                        window.showToast('已添加：' + suggestion.from + ' → ' + suggestion.to);
                    }
                } else {
                    if (window.showToast) {
                        window.showToast(result?.error || '添加失败', 'error');
                    }
                }
            } catch (error) {
                if (window.showToast) {
                    window.showToast('添加失败', 'error');
                }
            }
        }
        
        // 忽略建议
        function dismissSuggestion(idx) {
            if (idx < 0 || idx >= aiSuggestions.length) return;
            aiSuggestions.splice(idx, 1);
            renderAISuggestions();
            
            if (aiSuggestions.length === 0 && aiAnalysisResults) {
                aiAnalysisResults.classList.add('hidden');
            }
        }
        
        // 采纳全部建议
        async function acceptAllSuggestions() {
            if (aiSuggestions.length === 0) return;
            
            if (window.showConfirm && !(await window.showConfirm('确定采纳全部 ' + aiSuggestions.length + ' 条建议？'))) {
                return;
            }
            
            let successCount = 0;
            const failed = [];
            if (aiAnalyzeStatus) aiAnalyzeStatus.classList.remove('hidden');
            
            const total = aiSuggestions.length;
            for (let i = 0; i < total; i++) {
                const suggestion = aiSuggestions[i];
                setAnalysisStatus('采纳建议', Math.round((i / total) * 100), '正在写入同义词规则：' + suggestion.from + ' → ' + suggestion.to);
                try {
                    const result = await requestJson('/api/synonyms', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ tag: suggestion.from, standard: suggestion.to })
                    });
                    
                    if (result?.success) {
                        successCount++;
                    } else {
                        failed.push(suggestion.from);
                    }
                } catch (error) {
                    failed.push(suggestion.from);
                }
            }
            setAnalysisStatus('采纳完成', 100, '已处理全部 AI 合并建议');
            
            // 重新加载同义词列表
            if (typeof loadSynonymList === 'function') {
                await loadSynonymList();
            }
            
            aiSuggestions = [];
            if (aiAnalysisResults) {
                aiAnalysisResults.classList.add('hidden');
            }
            
            if (window.showToast) {
                if (failed.length > 0) {
                    window.showToast('已采纳 ' + successCount + ' 条，' + failed.length + ' 条失败', 'info');
                } else {
                    window.showToast('已采纳全部 ' + successCount + ' 条建议');
                }
            }
            if (aiAnalyzeStatus) aiAnalyzeStatus.classList.add('hidden');
        }
        
        // 忽略全部建议
        function dismissAllSuggestions() {
            if (aiSuggestions.length === 0) return;
            aiSuggestions = [];
            if (aiAnalysisResults) {
                aiAnalysisResults.classList.add('hidden');
            }
            if (window.showToast) {
                window.showToast('已忽略全部建议');
            }
        }
        
        // 绑定事件
        aiAnalyzeBtn.addEventListener('click', startAiAnalysis);
        
        if (acceptAllBtn) {
            acceptAllBtn.addEventListener('click', acceptAllSuggestions);
        }
        
        if (dismissAllBtn) {
            dismissAllBtn.addEventListener('click', dismissAllSuggestions);
        }
        
        console.log('✅ AI分析功能已初始化');
    }
    
    // 等待 DOM 加载完成
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAIAnalysis);
    } else {
        // DOM 已经加载完成，延迟一点执行，确保 app.js 先执行
        setTimeout(initAIAnalysis, 100);
    }
})();
