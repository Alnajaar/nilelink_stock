<?php
declare(strict_types=1);

require __DIR__ . '/config/bootstrap.php';

\NileLink\Http\Router::dispatch(\NileLink\Http\Request::fromGlobals());
