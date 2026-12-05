/* 违禁词检测工具 - 前端逻辑 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var TABS = ['ai', 'xianyu', 'douyin', 'xiaohongshu'];
  var currentTab = 'ai';
  var automata = {};      // tab -> AhoCorasick
  var CUSTOM_KEY = 'checkword_custom_v1';
  var batchMode = false;
  var batchRerun = null;

  var input = $('input');
  var result = $('result');
  var resultPanel = $('resultPanel');
  var hitSummary = $('hitSummary');
  var customWords = $('customWords');

  /* ---------- 词库加载 ---------- */
  function getWords(tab) {
    var data = (window.WORD_DATA && window.WORD_DATA[tab]) || [];
    var custom = getCustomWords();
    return data.concat(custom);
  }

  function getAutomaton(tab) {
    if (!automata[tab]) {
      automata[tab] = new window.AhoCorasick(getWords(tab));
    }
    return automata[tab];
  }

  function getCustomWords() {
    try {
      var raw = localStorage.getItem(CUSTOM_KEY);
      if (!raw) return [];
      return raw.split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    } catch (e) { return []; }
  }

  function saveCustomWords() {
    var raw = customWords.value.split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    var seen = {};
    var list = [];
    for (var i = 0; i < raw.length; i++) {
      if (!seen.hasOwnProperty(raw[i])) { seen[raw[i]] = true; list.push(raw[i]); }
    }
    try {
      localStorage.setItem(CUSTOM_KEY, list.join('\n'));
    } catch (e) {}
    customWords.value = list.join('\n');
    automata = {}; // 使自定义词立即生效
    updateCustomBadge();
    rerunCheck();
    showTip('已保存 ' + list.length + ' 个自定义词并生效');
  }

  function clearCustomWords() {
    customWords.value = '';
    try { localStorage.removeItem(CUSTOM_KEY); } catch (e) {}
    automata = {};
    updateCustomBadge();
    rerunCheck();
    showTip('已清空自定义词库');
  }

  function rerunCheck() {
    if (batchMode && batchRerun) { batchRerun(); return; }
    if (resultPanel.style.display !== 'none') { $('btnCheck').click(); }
  }

  function updateCustomBadge() {
    var words = getCustomWords();
    var badge = $('customBadge');
    var count = $('customCount');
    if (words.length) {
      badge.textContent = words.length;
      badge.hidden = false;
      count.textContent = '当前 ' + words.length + ' 个词';
    } else {
      badge.hidden = true;
      count.textContent = '暂无自定义词';
    }
    return words.length;
  }

  /* ---------- Tab 切换 ---------- */
  var tabsEl = $('tabs');
  tabsEl.addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    currentTab = btn.getAttribute('data-tab');
    Array.prototype.forEach.call(tabsEl.children, function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    updateCount();
    if (batchMode && batchRerun) batchRerun();
  });

  function updateCount() {
    $('charCount').textContent = input.value.length + ' 字';
  }

  /* ---------- 检测 ---------- */
  $('btnCheck').addEventListener('click', function () {
    var text = input.value;
    if (!text.trim()) {
      showToast('请先输入要检测的文本');
      return;
    }
    var ac = getAutomaton(currentTab);
    var found = ac.findAll(text);
    var words = found.words;

    result.innerHTML = ac.highlight(text);
    result.setAttribute('data-placeholder', '');
    resultPanel.style.display = 'block';

    if (words.length) {
      hitSummary.textContent = '发现 ' + words.length + ' 个疑似违规词：' + words.slice(0, 10).join('、') + (words.length > 10 ? ' 等' : '');
      hitSummary.className = 'hit-summary';
    } else {
      hitSummary.textContent = '未发现违规词 ✓';
      hitSummary.className = 'hit-summary clean';
    }
  });

  /* ---------- 复制结果 ---------- */
  $('btnCopyResult').addEventListener('click', function () {
    var text = result.innerText;
    if (!text) { showToast('暂无检测结果'); return; }
    copyText(text);
  });

  /* ---------- 清空 ---------- */
  $('btnReset').addEventListener('click', function () {
    input.value = '';
    result.innerHTML = '';
    result.setAttribute('data-placeholder', '检测结果将显示在这里');
    resultPanel.style.display = 'none';
    hitSummary.textContent = '';
    updateCount();
  });

  /* ---------- 复制链接（带当前文本） ---------- */
  $('btnCopyLink').addEventListener('click', function () {
    var url = location.origin + location.pathname;
    var text = input.value;
    if (text) {
      url += '?text=' + encodeURIComponent(text.slice(0, 5000));
    }
    copyText(url);
  });

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast('已复制');
      }, function () {
        fallbackCopy(text);
      });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('已复制'); } catch (e) { showToast('复制失败'); }
    document.body.removeChild(ta);
  }

  /* ---------- 二维码 ---------- */
  $('btnQr').addEventListener('click', function () {
    var box = $('qrModal');
    var qr = $('qrcode');
    qr.innerHTML = '';
    if (window.QRCode) {
      new QRCode(qr, { text: location.href, width: 180, height: 180 });
    } else {
      qr.textContent = '二维码组件加载失败，请复制链接使用';
    }
    box.classList.add('show');
  });

  /* ---------- 打赏 ---------- */
  $('btnDonate').addEventListener('click', function () {
    $('donateModal').classList.add('show');
  });

  /* ---------- 弹窗关闭 ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('.close-modal'), function (btn) {
    btn.addEventListener('click', function () {
      $(btn.getAttribute('data-close')).classList.remove('show');
    });
  });
  document.addEventListener('click', function (e) {
    if (e.target.classList && e.target.classList.contains('modal')) {
      e.target.classList.remove('show');
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      Array.prototype.forEach.call(document.querySelectorAll('.modal.show'), function (m) { m.classList.remove('show'); });
    }
  });

  /* ---------- 自定义词 ---------- */
  var customPanel = $('customPanel');
  $('btnCustom').addEventListener('click', function () {
    var willOpen = customPanel.hasAttribute('hidden');
    if (willOpen) {
      customPanel.removeAttribute('hidden');
    } else {
      customPanel.setAttribute('hidden', '');
    }
    $('btnCustom').classList.toggle('active', willOpen);
    if (willOpen) customWords.focus();
  });
  $('btnSaveCustom').addEventListener('click', saveCustomWords);
  $('btnClearCustom').addEventListener('click', clearCustomWords);
  customWords.value = getCustomWords().join('\n');
  updateCustomBadge();

  /* ---------- 批量检测 ---------- */
  function initBatch() {
    var modeSwitch = $('modeSwitch');
    var singlePanel = $('singlePanel');
    var batchPanel = $('batchPanel');
    if (!modeSwitch || !batchPanel) return;

    var batchInput = $('batchInput');
    var batchFile = $('batchFile');
    var batchCount = $('batchCount');
    var batchFileInfo = $('batchFileInfo');
    var batchResult = $('batchResult');
    var batchSummary = $('batchSummary');
    var batchTbody = $('batchTbody');
    var btnBatchCheck = $('btnBatchCheck');
    var btnBatchClear = $('btnBatchClear');
    var btnExportCsv = $('btnExportCsv');
    var btnExportExcel = $('btnExportExcel');
    var batchState = { results: [], items: null, fromFile: false };
    var excelJsPromise = null;

    function escapeHtml(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function riskLabel(risk) {
      return risk === 'high' ? '高' : risk === 'medium' ? '中' : '低';
    }

    function timestamp() {
      var d = new Date();
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
    }

    function getItems() {
      if (batchState.fromFile && batchState.items) return batchState.items.slice();
      var checked = document.querySelector('input[name="batchSplit"]:checked');
      var split = checked ? checked.value : 'line';
      var text = batchInput.value.replace(/\r\n/g, '\n');
      if (!text.trim()) return [];
      var parts = split === 'blank' ? text.split(/\n\s*\n/) : text.split('\n');
      return parts.map(function (s) { return s.trim(); }).filter(Boolean);
    }

    function updateBatchCount() {
      var count = getItems().length;
      batchCount.textContent = count + ' 条' + (count > 500 ? '（超出上限）' : '');
      batchCount.style.color = count > 500 ? 'var(--primary)' : '';
    }

    function setExportEnabled(enabled) {
      btnExportCsv.disabled = !enabled;
      btnExportExcel.disabled = !enabled;
    }

    function invalidateResults() {
      if (!batchState.results.length) return;
      batchState.results = [];
      batchResult.hidden = true;
      batchTbody.innerHTML = '';
      batchSummary.textContent = '';
      setExportEnabled(false);
    }

    function setItems(items, fileName) {
      if (items.length > 500) {
        items = items.slice(0, 500);
        showToast('单次最多 500 条，已截取前 500 条');
      }
      batchState.items = items.slice();
      batchState.fromFile = true;
      batchInput.value = items.join('\n');
      batchFileInfo.textContent = fileName
        ? '已读取 ' + fileName + '，共 ' + items.length + ' 条（单元格内换行不会拆分）'
        : '';
      updateBatchCount();
      invalidateResults();
    }

    function readAsArrayBuffer(file) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = reject;
        reader.readAsArrayBuffer(file);
      });
    }

    function readTextSmart(file) {
      return readAsArrayBuffer(file).then(function (buf) {
        var text = new TextDecoder('utf-8').decode(buf);
        if (text.indexOf('\uFFFD') !== -1) {
          try { text = new TextDecoder('gbk').decode(buf); } catch (e) {}
        }
        return text.replace(/^\uFEFF/, '');
      });
    }

    function loadExcelJS() {
      if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
      if (!excelJsPromise) {
        excelJsPromise = new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = '/check-word/js/exceljs.min.js?v=1';
          s.async = true;
          s.onload = function () {
            if (window.ExcelJS) resolve(window.ExcelJS);
            else reject(new Error('ExcelJS not available'));
          };
          s.onerror = function () { reject(new Error('ExcelJS load failed')); };
          document.head.appendChild(s);
        });
      }
      return excelJsPromise;
    }

    function parseCSV(text) {
      var rows = [];
      var row = [];
      var field = '';
      var inQuotes = false;
      for (var i = 0; i < text.length; i++) {
        var c = text[i];
        if (inQuotes) {
          if (c === '"') {
            if (text[i + 1] === '"') { field += '"'; i++; }
            else inQuotes = false;
          } else {
            field += c;
          }
        } else if (c === '"') {
          inQuotes = true;
        } else if (c === ',') {
          row.push(field);
          field = '';
        } else if (c === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else if (c !== '\r') {
          field += c;
        }
      }
      if (field || row.length) {
        row.push(field);
        rows.push(row);
      }
      return rows;
    }

    function looksLikeHeader(value) {
      return /^(文本|内容|文案|标题|句子|段落|text|content|title)$/i.test(String(value || '').trim());
    }

    function cellText(value) {
      if (value == null) return '';
      if (typeof value === 'object') {
        if (value.richText) return value.richText.map(function (r) { return r.text; }).join('');
        if (value.text != null) return String(value.text);
        if (value.result != null) return String(value.result);
        if (value instanceof Date) return value.toISOString().slice(0, 10);
      }
      return String(value);
    }

    function handleFile() {
      var file = batchFile.files && batchFile.files[0];
      if (!file) return;
      var name = file.name || '';
      var ext = (name.split('.').pop() || '').toLowerCase();
      if (file.size > 10 * 1024 * 1024) {
        showToast('文件不能超过 10MB');
        batchFile.value = '';
        return;
      }
      batchFileInfo.textContent = '正在读取：' + name;

      if (ext === 'txt') {
        readTextSmart(file).then(function (text) {
          batchState.items = null;
          batchState.fromFile = false;
          batchInput.value = text;
          batchFileInfo.textContent = '已读取 ' + name + '，共 ' + getItems().length + ' 条';
          updateBatchCount();
          invalidateResults();
        }).catch(function () { showToast('文件读取失败'); });
      } else if (ext === 'csv') {
        readTextSmart(file).then(function (text) {
          var rows = parseCSV(text);
          var items = [];
          rows.forEach(function (row, index) {
            var val = String(row[0] == null ? '' : row[0]).trim();
            if (!val) return;
            if (index === 0 && looksLikeHeader(val)) return;
            items.push(val);
          });
          setItems(items, name);
        }).catch(function () { showToast('CSV 读取失败'); });
      } else if (ext === 'xlsx') {
        loadExcelJS().then(function (ExcelJS) {
          return readAsArrayBuffer(file).then(function (buf) {
            var wb = new ExcelJS.Workbook();
            return wb.xlsx.load(buf).then(function () {
              var ws = wb.worksheets[0];
              var items = [];
              var first = true;
              if (!ws) throw new Error('empty workbook');
              ws.eachRow({ includeEmpty: false }, function (row) {
                var val = cellText(row.getCell(1).value).trim();
                if (!val) return;
                if (first) {
                  first = false;
                  if (looksLikeHeader(val)) return;
                }
                items.push(val);
              });
              setItems(items, name);
            });
          });
        }).catch(function () {
          showToast('Excel 读取失败，请确认是 .xlsx 文件');
        });
      } else {
        showToast('仅支持 txt、csv、xlsx 文件');
      }
      batchFile.value = '';
    }

    function setMode(next) {
      batchMode = next === 'batch';
      Array.prototype.forEach.call(modeSwitch.querySelectorAll('.mode-btn'), function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-mode') === next);
      });
      singlePanel.hidden = batchMode;
      batchPanel.hidden = !batchMode;
      if (batchMode) {
        resultPanel.style.display = 'none';
        updateBatchCount();
        batchInput.focus();
      } else if (result.innerHTML.trim()) {
        resultPanel.style.display = 'block';
      }
    }

    function runBatchCheck(silent) {
      var items = getItems();
      if (!items.length) {
        if (!silent) showToast('请先输入或上传要检测的文本');
        return;
      }
      if (items.length > 500) {
        showToast('单次最多 500 条，请分批检测');
        return;
      }

      var ac = getAutomaton(currentTab);
      var results = items.map(function (text, index) {
        var found = ac.findAll(text);
        var occurrences = found.positions.length;
        var risk = occurrences === 0 ? 'low' : (occurrences >= 3 ? 'high' : 'medium');
        return {
          idx: index + 1,
          text: text,
          words: found.words,
          occurrences: occurrences,
          positions: found.positions,
          risk: risk
        };
      });

      batchState.results = results;
      renderBatchResults(results, ac);
      setExportEnabled(true);
      batchResult.hidden = false;
      if (!silent && batchResult.scrollIntoView) {
        batchResult.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function renderBatchResults(results, ac) {
      var hitItems = 0;
      var totalHits = 0;
      results.forEach(function (r) {
        if (r.occurrences > 0) hitItems++;
        totalHits += r.occurrences;
      });
      batchSummary.textContent = '共 ' + results.length + ' 条，命中 ' + hitItems + ' 条，累计命中 ' + totalHits + ' 次';
      batchSummary.className = 'batch-summary' + (hitItems ? '' : ' clean');

      var html = results.map(function (r) {
        var previewText = r.text.length > 200 ? r.text.slice(0, 200) + '…' : r.text;
        var fullText = r.text.length > 5000 ? r.text.slice(0, 5000) + '…' : r.text;
        var previewHtml = ac.highlight(previewText);
        var fullHtml = ac.highlight(fullText);
        var wordsHtml = r.words.length ? r.words.map(escapeHtml).join('、') : '-';
        var label = riskLabel(r.risk);
        return '<tr>' +
          '<td class="num">' + r.idx + '</td>' +
          '<td><div class="batch-text">' + previewHtml + '</div></td>' +
          '<td class="num">' + r.occurrences + '</td>' +
          '<td class="hits-cell">' + wordsHtml + '</td>' +
          '<td><span class="risk risk-' + r.risk + '">' + label + '</span></td>' +
          '<td><button type="button" class="link-btn batch-view" data-idx="' + r.idx + '">查看</button></td>' +
          '</tr>' +
          '<tr class="batch-detail" data-detail="' + r.idx + '" hidden><td colspan="6"><div class="batch-full">' + fullHtml + '</div></td></tr>';
      }).join('');
      batchTbody.innerHTML = html;
    }

    function mergePositions(positions) {
      var sorted = positions.slice().sort(function (a, b) { return a.index - b.index; });
      var merged = [];
      for (var i = 0; i < sorted.length; i++) {
        var p = sorted[i];
        var start = p.index;
        var end = start + p.word.length;
        var last = merged[merged.length - 1];
        if (last && start < last.end) {
          if (end > last.end) { last.end = end; last.word = p.word; }
        } else {
          merged.push({ start: start, end: end, word: p.word });
        }
      }
      return merged;
    }

    function bracketHits(text, positions) {
      var merged = mergePositions(positions);
      var out = '';
      var pos = 0;
      merged.forEach(function (seg) {
        out += text.slice(pos, seg.start) + '【' + text.slice(seg.start, seg.end) + '】';
        pos = seg.end;
      });
      return out + text.slice(pos);
    }

    function csvEscape(value) {
      var s = value == null ? '' : String(value);
      // 防止 Excel 把以 = + - @ 开头的文本当成公式执行
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    function downloadBlob(data, filename, mime) {
      var blob = new Blob([data], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1000);
    }

    function exportCsv() {
      if (!batchState.results.length) { showToast('请先批量检测'); return; }
      var rows = [['序号', '原文', '高亮文本', '命中词', '命中次数', '风险等级']];
      batchState.results.forEach(function (r) {
        rows.push([
          r.idx,
          r.text,
          bracketHits(r.text, r.positions),
          r.words.join('、'),
          r.occurrences,
          riskLabel(r.risk)
        ]);
      });
      var csv = '\uFEFF' + rows.map(function (row) {
        return row.map(csvEscape).join(',');
      }).join('\r\n');
      downloadBlob(csv, '违禁词批量检测-' + timestamp() + '.csv', 'text/csv;charset=utf-8');
    }

    function buildRichText(text, positions) {
      var merged = mergePositions(positions);
      if (!merged.length) return text;
      var runs = [];
      var pos = 0;
      merged.forEach(function (seg) {
        if (seg.start > pos) {
          runs.push({ text: text.slice(pos, seg.start), font: { color: { argb: 'FF2B2F36' } } });
        }
        runs.push({ text: text.slice(seg.start, seg.end), font: { color: { argb: 'FFE63B3B' }, bold: true } });
        pos = seg.end;
      });
      if (pos < text.length) {
        runs.push({ text: text.slice(pos), font: { color: { argb: 'FF2B2F36' } } });
      }
      return { richText: runs };
    }

    function exportExcel() {
      if (!batchState.results.length) { showToast('请先批量检测'); return; }
      showToast('正在生成 Excel...');
      loadExcelJS().then(function (ExcelJS) {
        var wb = new ExcelJS.Workbook();
        var ws = wb.addWorksheet('检测结果');
        ws.columns = [
          { header: '序号', key: 'idx', width: 8 },
          { header: '原文（违禁词标红）', key: 'text', width: 60 },
          { header: '命中次数', key: 'count', width: 10 },
          { header: '命中词', key: 'words', width: 30 },
          { header: '风险等级', key: 'risk', width: 10 }
        ];

        var header = ws.getRow(1);
        header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE63B3B' } };
        header.alignment = { vertical: 'middle', horizontal: 'center' };
        header.height = 24;

        batchState.results.forEach(function (r) {
          var text = r.text.length > 30000 ? r.text.slice(0, 30000) : r.text;
          var positions = r.positions.filter(function (p) { return p.index < text.length; });
          var row = ws.addRow({
            idx: r.idx,
            text: buildRichText(text, positions),
            count: r.occurrences,
            words: r.words.join('、') || '-',
            risk: riskLabel(r.risk)
          });
          row.getCell(1).alignment = { vertical: 'top', horizontal: 'center' };
          row.getCell(2).alignment = { vertical: 'top', wrapText: true };
          row.getCell(3).alignment = { vertical: 'top', horizontal: 'center' };
          row.getCell(4).alignment = { vertical: 'top', wrapText: true };
          row.getCell(5).alignment = { vertical: 'top', horizontal: 'center' };
          if (r.occurrences > 0) {
            row.getCell(4).font = { color: { argb: 'FFE63B3B' }, bold: true };
          }
          var fillColor = r.risk === 'high' ? 'FFFFE3E3' : r.risk === 'medium' ? 'FFFFF3D6' : 'FFE8F7EE';
          row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
        });

        ws.views = [{ state: 'frozen', ySplit: 1 }];
        ws.autoFilter = 'A1:E1';
        return wb.xlsx.writeBuffer().then(function (buffer) {
          downloadBlob(
            buffer,
            '违禁词批量检测-' + timestamp() + '.xlsx',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
        });
      }).catch(function () {
        showToast('Excel 组件加载失败，请改用 CSV 导出');
      });
    }

    modeSwitch.addEventListener('click', function (e) {
      var btn = e.target.closest('.mode-btn');
      if (!btn) return;
      setMode(btn.getAttribute('data-mode'));
    });

    Array.prototype.forEach.call(document.querySelectorAll('input[name="batchSplit"]'), function (radio) {
      radio.addEventListener('change', function () {
        batchState.items = null;
        batchState.fromFile = false;
        updateBatchCount();
        invalidateResults();
      });
    });

    batchInput.addEventListener('input', function () {
      batchState.items = null;
      batchState.fromFile = false;
      updateBatchCount();
      invalidateResults();
    });
    batchFile.addEventListener('change', handleFile);
    btnBatchCheck.addEventListener('click', function () { runBatchCheck(false); });
    btnBatchClear.addEventListener('click', function () {
      batchState.items = null;
      batchState.fromFile = false;
      batchInput.value = '';
      batchFileInfo.textContent = '';
      invalidateResults();
      updateBatchCount();
      batchInput.focus();
    });
    btnExportCsv.addEventListener('click', exportCsv);
    btnExportExcel.addEventListener('click', exportExcel);
    batchTbody.addEventListener('click', function (e) {
      var btn = e.target.closest('.batch-view');
      if (!btn) return;
      var idx = btn.getAttribute('data-idx');
      var detail = batchTbody.querySelector('tr[data-detail="' + idx + '"]');
      if (!detail) return;
      detail.hidden = !detail.hidden;
      btn.textContent = detail.hidden ? '查看' : '收起';
    });

    batchRerun = function () {
      if (batchState.results.length) runBatchCheck(true);
    };

    var initialMode = window.CHECKWORD_DEFAULT_MODE === 'batch' ? 'batch' : 'single';
    try {
      if (new URLSearchParams(location.search).get('mode') === 'batch') initialMode = 'batch';
    } catch (e) {}
    if (initialMode === 'batch') setMode('batch');
    if (window.CHECKWORD_HIDE_MODE_SWITCH) modeSwitch.hidden = true;
    updateBatchCount();
  }

  initBatch();

  /* ---------- 输入计数 ---------- */
  input.addEventListener('input', updateCount);

  /* ---------- URL 参数预填 ---------- */
  (function () {
    var params = new URLSearchParams(location.search);
    var t = params.get('text');
    if (t) {
      input.value = t;
      updateCount();
      $('btnCheck').click();
    }
  })();

  /* ---------- Toast ---------- */
  var toastEl = null;
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }

  function showTip(msg) {
    var tip = $('customTip');
    tip.textContent = msg;
    clearTimeout(tip._t);
    tip._t = setTimeout(function () { tip.textContent = ''; }, 2000);
  }

  /* ---------- 页脚链接 ---------- */
  (function () {
    var link = $('footerLink');
    if (!link) return;
    var fallback = link.getAttribute('href');
    fetch('https://weiyingjun.top/link_config.json', { cache: 'no-store' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.link_url) {
          link.href = data.link_url;
          link.target = '_blank';
        }
      })
      .catch(function () { link.href = fallback; });
  })();
})();
