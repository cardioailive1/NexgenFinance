/* NexGen Finance: source-document attachments and report exports.
   Files are read in the browser; only the extracted text is sent to the server.
   Libraries are loaded on demand, the first time they are needed. */
(function () {
  'use strict';
  var MAX_FILES = 5, MAX_FILE_BYTES = 15 * 1024 * 1024, MAX_CHARS = 60000;
  var JS = 'https://cdn.jsdelivr.net/npm/';
  var LIBS = {
    pdfjs:     [JS + 'pdfjs-dist@3.11.174/build/pdf.min.js', 'pdfjsLib'],
    mammoth:   [JS + 'mammoth@1.8.0/mammoth.browser.min.js', 'mammoth'],
    xlsx:      ['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', 'XLSX'],
    jszip:     [JS + 'jszip@3.10.1/dist/jszip.min.js', 'JSZip'],
    autotable: [JS + 'jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js', null],
    docx:      [JS + 'docx@8.5.0/build/index.umd.js', 'docx'],
    pptx:      [JS + 'pptxgenjs@3.12.0/dist/pptxgen.bundle.js', 'PptxGenJS']
  };
  var loading = {};
  function lib(name) {
    var url = LIBS[name][0], glob = LIBS[name][1];
    if (!loading[name]) {
      loading[name] = new Promise(function (ok, fail) {
        var s = document.createElement('script');
        s.src = url;
        s.onload = function () { ok(glob ? window[glob] : true); };
        s.onerror = function () { delete loading[name]; s.remove(); fail(new Error('Could not load the ' + name + ' library')); };
        document.head.appendChild(s);
      });
    }
    return loading[name];
  }

  /* ── ATTACHMENTS ─────────────────────────────────────────────── */
  var docs = [], reading = 0, generation = 0;

  function readPdf(buf) {
    return lib('pdfjs').then(function (pdfjs) {
      pdfjs.GlobalWorkerOptions.workerSrc = JS + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js';
      return pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise;
    }).then(function (pdf) {
      var pages = [];
      for (var i = 1; i <= Math.min(pdf.numPages, 200); i++) {
        pages.push(pdf.getPage(i).then(function (p) { return p.getTextContent(); }).then(function (c) {
          return c.items.map(function (it) { return it.str + (it.hasEOL ? '\n' : ' '); }).join('');
        }));
      }
      return Promise.all(pages).then(function (t) { return t.join('\n'); });
    });
  }
  function readPptx(buf) {
    return lib('jszip').then(function (Z) { return Z.loadAsync(buf); }).then(function (zip) {
      var num = function (n) { return +n.match(/(\d+)\.xml$/)[1]; };
      var names = Object.keys(zip.files).filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); })
        .sort(function (a, b) { return num(a) - num(b); });
      return Promise.all(names.map(function (n) { return zip.files[n].async('string'); })).then(function (xml) {
        return xml.map(function (x, i) {
          var d = new DOMParser().parseFromString(x, 'application/xml');
          return '--- Slide ' + (i + 1) + ' ---\n' + Array.from(d.getElementsByTagName('a:t')).map(function (e) { return e.textContent; }).join('\n');
        }).join('\n');
      });
    });
  }
  function extract(file) {
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    if (['txt', 'csv', 'md', 'json', 'tsv'].indexOf(ext) !== -1) return file.text();
    return file.arrayBuffer().then(function (buf) {
      if (ext === 'pdf') return readPdf(buf);
      if (ext === 'pptx') return readPptx(buf);
      if (ext === 'docx') return lib('mammoth').then(function (m) { return m.extractRawText({ arrayBuffer: buf }); }).then(function (r) { return r.value; });
      if (ext === 'xlsx' || ext === 'xls') return lib('xlsx').then(function (X) {
        var wb = X.read(buf, { type: 'array' });
        return wb.SheetNames.map(function (n) { return '--- Sheet: ' + n + ' ---\n' + X.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false }); }).join('\n');
      });
      throw new Error('Unsupported file type');
    });
  }
  function used() { return docs.reduce(function (n, d) { return n + d.text.length; }, 0); }

  function addFiles(files) {
    var mine = generation;
    Array.from(files).forEach(function (file) {
      if (docs.length + reading >= MAX_FILES) return toast('You can attach up to ' + MAX_FILES + ' files');
      if (file.size > MAX_FILE_BYTES) return toast(file.name + ' is over 15 MB');
      reading++; paint();
      extract(file).then(function (text) {
        if (mine !== generation) return;
        text = (text || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        if (!text) return toast('No readable text in ' + file.name + ' (scanned images are not supported)');
        var room = MAX_CHARS - used();
        if (room <= 0) return toast('Attachment limit reached: ' + file.name + ' was not added');
        docs.push({ name: file.name.slice(0, 200), text: text.slice(0, room), cut: text.length > room });
      }).catch(function (e) { toast('Could not read ' + file.name + ': ' + e.message); })
        .finally(function () { if (mine === generation) { reading--; paint(); } });
    });
  }
  function paint() {
    var list = document.getElementById('nxFileList');
    if (!list) return;
    list.innerHTML = docs.map(function (d, i) {
      return '<span class="nx-chip' + (d.cut ? ' warn' : '') + '">' + esc(d.name) +
        ' <small>' + (d.cut ? 'shortened to fit' : d.text.length.toLocaleString() + ' characters') + '</small>' +
        '<button type="button" data-i="' + i + '" aria-label="Remove file">&times;</button></span>';
    }).join('') + (reading ? '<span class="nx-chip">Reading&hellip;</span>' : '');
  }
  function mount() {
    var btn = document.getElementById('genBtn');
    if (!btn) return;
    generation++; docs = []; reading = 0;
    var box = document.createElement('div');
    box.className = 'nx-attach';
    box.innerHTML = '<span class="field-label">Company documents (optional)</span>' +
      '<label class="nx-drop" id="nxDrop"><input type="file" id="nxFiles" multiple accept=".pdf,.docx,.xlsx,.xls,.csv,.tsv,.pptx,.txt,.md,.json"/>' +
      '<b>Drop files here or click to browse</b><span>PDF, Word, Excel, PowerPoint, CSV or text. Up to 5 files.</span></label>' +
      '<div id="nxFileList" class="nx-files"></div>' +
      '<div class="nx-hint">Files are read in your browser and only their text is sent for analysis. With a file attached, the fields above become optional.</div>';
    btn.parentNode.parentNode.insertBefore(box, btn.parentNode);
    var input = box.querySelector('#nxFiles'), drop = box.querySelector('#nxDrop');
    input.addEventListener('change', function () { addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
    box.querySelector('#nxFileList').addEventListener('click', function (e) {
      var i = e.target.getAttribute('data-i');
      if (i !== null) { docs.splice(+i, 1); paint(); }
    });
  }
  window.nxDocs = {
    count: function () { return docs.length; },
    busy: function () { return reading > 0; },
    clear: function () { generation++; docs = []; reading = 0; paint(); },
    mount: mount,
    payload: function () { return docs.map(function (d) { return { name: d.name, text: d.text }; }); }
  };
  var originalRender = window.renderForm;
  window.renderForm = function (type) { originalRender(type); mount(); };

  /* ── EXPORTS ─────────────────────────────────────────────────── */
  function plain(s) { return String(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`/g, '').replace(/^\*(.+)\*$/, '$1').trim(); }
  function cells(line) { return line.trim().replace(/^\||\|$/g, '').split('|').map(plain); }

  function blocks() {
    var src = _lastReportText.replace(/##XAI##([\s\S]*?)##XAI##/g, '\n\n## Notes and disclaimer\n$1\n');
    var out = [], table = null;
    src.split('\n').forEach(function (raw) {
      var line = raw.trim(), m;
      if (/^\|.*\|$/.test(line)) {
        if (/^\|[\s:|-]+\|$/.test(line)) return;
        if (!table) { table = { t: 'table', rows: [] }; out.push(table); }
        table.rows.push(cells(line));
        return;
      }
      table = null;
      if (!line || /^([-*_])\1{2,}$/.test(line)) return;
      if ((m = line.match(/^(#{1,6})\s+(.*)/))) out.push({ t: 'h', level: Math.min(m[1].length, 3), text: plain(m[2]) });
      else if ((m = line.match(/^[-*•]\s+(.*)/))) out.push({ t: 'li', text: plain(m[1]) });
      else out.push({ t: 'p', text: plain(line) });
    });
    out.forEach(function (b) {
      if (b.t !== 'table') return;
      var w = Math.max.apply(null, b.rows.map(function (r) { return r.length; }));
      b.rows.forEach(function (r) { while (r.length < w) r.push(''); });
    });
    return out;
  }
  function title() { return String(_lastReportTitle || 'Financial Report'); }
  function fileName(ext) {
    return (title().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'report') + '.' + ext;
  }
  function footer() { return 'NexGen Finance · Corverxis Technologies · ' + new Date().toLocaleDateString(); }
  function save(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  function pdf() {
    return lib('autotable').then(function () {
      var doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
      var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 48, y = 60;
      // the built-in PDF fonts only cover Latin-1
      var t = function (s) { return String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014\u2212]/g, '-').replace(/\u2022/g, '-').replace(/\u2026/g, '...').replace(/\u2192/g, '->').replace(/\u2248/g, '~').replace(/\u2264/g, '<=').replace(/\u2265/g, '>=').replace(/\u20AC/g, 'EUR ').replace(/[^\x20-\xFF\n]/g, ''); };
      function write(text, size, bold, indent) {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(2, 24, 48);
        doc.splitTextToSize(t(text), W - M * 2 - indent).forEach(function (l) {
          if (y > H - 60) { doc.addPage(); y = 60; }
          doc.text(l, M + indent, y); y += size * 1.45;
        });
      }
      write(title(), 18, true, 0);
      doc.setDrawColor(0, 212, 255); doc.setLineWidth(1.5); doc.line(M, y - 12, W - M, y - 12); y += 8;
      blocks().forEach(function (b) {
        if (b.t === 'h') { y += 8; write(b.text, b.level === 1 ? 14 : 12, true, 0); }
        else if (b.t === 'li') write('- ' + b.text, 10, false, 10);
        else if (b.t === 'p') { write(b.text, 10, false, 0); y += 3; }
        else {
          var rows = b.rows.map(function (r) { return r.map(t); });
          doc.autoTable({ head: [rows[0]], body: rows.slice(1), startY: y, margin: { left: M, right: M },
            styles: { fontSize: 9, textColor: [2, 24, 48] }, headStyles: { fillColor: [2, 24, 48], textColor: [255, 255, 255] } });
          y = doc.lastAutoTable.finalY + 20;
        }
      });
      for (var p = 1; p <= doc.getNumberOfPages(); p++) {
        doc.setPage(p); doc.setFontSize(8); doc.setTextColor(130, 140, 150); doc.text(t(footer()), M, H - 24);
      }
      doc.save(fileName('pdf'));
    });
  }

  // "$1,200" / "(500)" / "12.5%" become real numbers so spreadsheets can total them
  function cell(s) {
    var m = String(s).match(/^(\()?(-)?\s?(\$)?\s?(-)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(%)?(\))?$/);
    if (!m || !!m[1] !== !!m[8] || (/^0\d/.test(m[5]))) return s;
    var v = parseFloat(m[5].replace(/,/g, '') + (m[6] || ''));
    if (m[1] || m[2] || m[4]) v = -v;
    var dec = m[6] ? '.' + '0'.repeat(m[6].length - 1) : '';
    if (m[7]) return { t: 'n', v: v / 100, z: '0' + dec + '%' };
    if (m[3]) return { t: 'n', v: v, z: '$#,##0' + dec + ';-$#,##0' + dec };
    if (m[5].indexOf(',') !== -1) return { t: 'n', v: v, z: '#,##0' + dec };
    return { t: 'n', v: v };
  }
  function xlsx() {
    return lib('xlsx').then(function (X) {
      var wb = X.utils.book_new(), all = [[title()], []], n = 0;
      var width = function (rows) {
        var w = [];
        rows.forEach(function (r) { r.forEach(function (c, i) { var len = String(c && c.v !== undefined ? c.v : c).length + 3; w[i] = { wch: Math.min(60, Math.max(w[i] ? w[i].wch : 12, len)) }; }); });
        return w;
      };
      var tables = [];
      blocks().forEach(function (b) {
        if (b.t === 'table') {
          var rows = b.rows.map(function (r, i) { return i ? r.map(cell) : r; });
          tables.push(rows); all.push.apply(all, rows); all.push([]);
        } else all.push([b.t === 'li' ? '• ' + b.text : b.text]);
      });
      var add = function (rows, name) { var ws = X.utils.aoa_to_sheet(rows); ws['!cols'] = width(rows); X.utils.book_append_sheet(wb, ws, name); };
      add(all, 'Report');
      tables.forEach(function (rows) { add(rows, 'Table ' + (++n)); });
      X.writeFile(wb, fileName('xlsx'));
    });
  }

  function gsheets() {
    var safe = function (c) { c = String(c).replace(/[\t\n]/g, ' '); return /^[=+@]|^-(?![\s$]?[\d(])/.test(c) ? "'" + c : c; };
    var rows = [[title()], []];
    blocks().forEach(function (b) {
      if (b.t === 'table') { rows.push.apply(rows, b.rows); rows.push([]); }
      else rows.push([b.t === 'li' ? '• ' + b.text : b.text]);
    });
    var tsv = rows.map(function (r) { return r.map(safe).join('\t'); }).join('\n');
    var copied = navigator.clipboard.writeText(tsv);
    window.open('https://sheets.new', '_blank', 'noopener');
    return copied.then(function () { toast('Copied. In the new Google Sheet, click cell A1 and paste (Ctrl+V or Cmd+V).'); return true; });
  }

  function word() {
    return lib('docx').then(function (d) {
      var kids = [new d.Paragraph({ text: title(), heading: d.HeadingLevel.TITLE })];
      blocks().forEach(function (b) {
        if (b.t === 'h') kids.push(new d.Paragraph({ text: b.text, heading: d.HeadingLevel['HEADING_' + b.level] }));
        else if (b.t === 'li') kids.push(new d.Paragraph({ text: b.text, bullet: { level: 0 } }));
        else if (b.t === 'p') kids.push(new d.Paragraph({ text: b.text, spacing: { after: 120 } }));
        else {
          kids.push(new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, rows: b.rows.map(function (r, i) {
            return new d.TableRow({ tableHeader: i === 0, children: r.map(function (c) {
              return new d.TableCell({ children: [new d.Paragraph({ children: [new d.TextRun({ text: c, bold: i === 0 })] })] });
            }) });
          }) }));
          kids.push(new d.Paragraph(''));
        }
      });
      kids.push(new d.Paragraph({ children: [new d.TextRun({ text: footer(), size: 16, color: '808A96' })] }));
      return d.Packer.toBlob(new d.Document({ sections: [{ children: kids }] })).then(function (blob) { save(blob, fileName('docx')); });
    });
  }

  function pptx() {
    return lib('pptx').then(function (P) {
      var deck = new P(); deck.layout = 'LAYOUT_WIDE';
      deck.defineSlideMaster({ title: 'NX', background: { color: 'FFFFFF' }, objects: [
        { rect: { x: 0, y: 0, w: '100%', h: 0.12, fill: { color: '00D4FF' } } },
        { text: { text: footer(), options: { x: 0.5, y: 7.05, w: 9, h: 0.3, fontSize: 9, color: '808A96' } } }
      ] });
      var cover = deck.addSlide(); cover.background = { color: '021830' };
      cover.addText(title(), { x: 0.8, y: 2.2, w: 11.7, h: 1.8, fontSize: 36, bold: true, color: 'FFFFFF' });
      cover.addText('NexGen Finance · Corverxis Technologies', { x: 0.8, y: 4.2, w: 11.7, h: 0.5, fontSize: 16, color: '00D4FF' });
      var heading = title(), bullets = [], size = 0;
      var slide = function () {
        var s = deck.addSlide({ masterName: 'NX' });
        s.addText(heading, { x: 0.5, y: 0.35, w: 12.3, h: 0.7, fontSize: 24, bold: true, color: '021830' });
        return s;
      };
      var flush = function () {
        if (!bullets.length) return;
        slide().addText(bullets.map(function (b) { return { text: b.text, options: { bullet: b.li, breakLine: true } }; }),
          { x: 0.5, y: 1.25, w: 12.3, h: 5.6, fontSize: 14, color: '1E3550', valign: 'top', fit: 'shrink' });
        bullets = []; size = 0;
      };
      blocks().forEach(function (b) {
        if (b.t === 'h') { flush(); heading = b.text; }
        else if (b.t === 'table') {
          flush();
          // header row repeats on each slide
          for (var i = 1; i < Math.max(2, b.rows.length); i += 12) {
            var rows = [b.rows[0].map(function (c) { return { text: c, options: { bold: true, color: 'FFFFFF', fill: { color: '021830' } } }; })]
              .concat(b.rows.slice(i, i + 12).map(function (r) { return r.map(function (c) { return { text: c }; }); }));
            slide().addTable(rows, { x: 0.5, y: 1.25, w: 12.3, fontSize: b.rows[0].length > 6 ? 9 : 12, color: '1E3550', border: { pt: 0.5, color: 'C9D6E2' } });
          }
        } else {
          for (var rest = b.text; rest; rest = rest.slice(700)) {
            var part = rest.slice(0, 700);
            if (size + part.length > 750 || bullets.length >= 8) flush();
            bullets.push({ text: part, li: b.t === 'li' }); size += part.length;
          }
        }
      });
      flush();
      return deck.writeFile({ fileName: fileName('pptx') });
    });
  }

  var EXPORTS = { pdf: pdf, xlsx: xlsx, gsheets: gsheets, docx: word, pptx: pptx };
  window.nxExport = function (kind) {
    if (!window._lastReportText && !_lastReportText) return toast('Generate a report first');
    if (kind !== 'gsheets') toast('Preparing download…');
    var fail = function (e) { toast('Export failed: ' + e.message); };
    try { EXPORTS[kind]().then(function (quiet) { if (!quiet) toast('✓ Downloaded'); }).catch(fail); }
    catch (e) { fail(e); }
  };
})();
