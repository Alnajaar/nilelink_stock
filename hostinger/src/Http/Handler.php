<?php
declare(strict_types=1);

namespace NileLink\Http;

interface Handler
{
    public static function handles(Request $request): bool;

    public static function handle(Request $request): ApiResult;
}
