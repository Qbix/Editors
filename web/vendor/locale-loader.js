/**
 * OnlyOffice dynamic locale loader.
 *
 * Place this script tag AFTER require.js but BEFORE app.js loads.
 * It reads the lang parameter from the URL, fetches the matching
 * locale JSON, and pre-defines it as the RequireJS module that
 * app.js will require.
 *
 * The npm package hardcodes: require(["<editor>/main/locale/zh.json",...])
 * By defining that module name before app.js runs, RequireJS uses
 * our content instead of the Chinese fallback baked into app.js.
 */
(function () {
    var path = location.pathname;
    var editor = '';
    if (path.indexOf('documenteditor') !== -1)         editor = 'documenteditor';
    else if (path.indexOf('spreadsheeteditor') !== -1)  editor = 'spreadsheeteditor';
    else if (path.indexOf('presentationeditor') !== -1) editor = 'presentationeditor';
    if (!editor) return;

    var params = new URLSearchParams(location.search);
    var lang = (params.get('lang') || 'en').toLowerCase();
    // Handle region codes: pt-BR → pt, zh-TW → zh, etc.
    if (lang.indexOf('-') !== -1) lang = lang.split('-')[0];

    var supported = 'ar de en es fr he it ja ko nl pl pt ru tr zh'.split(' ');
    if (supported.indexOf(lang) === -1) lang = 'en';

    // Fetch locale JSON synchronously (must complete before app.js parses)
    var url = '../../../../locales/' + editor + '/' + lang + '.json';
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    try { xhr.send(); } catch (e) { return; }
    if (xhr.status !== 200) return;

    var data;
    try { data = JSON.parse(xhr.responseText); } catch (e) { return; }

    // Pre-define the module that app.js will require.
    // RequireJS honors the first define() for a given module name,
    // so this takes priority over the one baked into app.js.
    var moduleName = editor + '/main/locale/zh.json';
    if (typeof define === 'function' && define.amd) {
        define(moduleName, function () { return data; });
    }
})();
