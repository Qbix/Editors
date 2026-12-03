<?php
/**
 * @module Editors
 */

/**
 * Default response handler for Editors/collab.
 * Renders the collaborative editor view.
 *
 * @class Editors_collab
 * @static
 */
function Editors_collab_response()
{
    $mode = Q_Request::special('mode', 'docs');
    $publisherId = Q_Request::special('publisherId', null);
    $streamName = Q_Request::special('streamName', null);

    Q_Response::addScript('{{Editors}}/js/lib/yjs.min.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/lib/codemirror.min.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/lib/univer-bundle.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/lib/fabric.min.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/lib/marked.min.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/onlyoffice-integration.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/streams-shim.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/methods/Editors/YjsProvider.js', 'Editors');
    Q_Response::addScript('{{Editors}}/js/methods/Editors/DocStore.js', 'Editors');

    Q_Response::setToolOptions('Editors/collab', array(
        'mode'        => $mode,
        'publisherId' => $publisherId,
        'streamName'  => $streamName,
        'jetUrl'      => Q_Config::get('Editors', 'collab', 'jetUrl', Q::ifset($options, 'jetUrl', null)),
        'modes'       => Editors::modes(),
    ));
}
