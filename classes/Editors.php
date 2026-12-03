<?php
/**
 * @module Editors
 */
/**
 * Static methods for the Editors plugin
 * @class Editors
 * @extends Base_Editors
 */
abstract class Editors extends Base_Editors
{
    /**
     * Get the supported editor modes
     * @method modes
     * @static
     * @return {array}
     */
    static function modes()
    {
        $config = Q_Config::get('Editors', 'modes', array());
        return array_keys(array_filter($config));
    }
}
