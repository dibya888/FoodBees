<?php
// Database connection with environment-variable support (for Render or other hosts)
$db_host = getenv('DB_HOST') !== false ? getenv('DB_HOST') : 'localhost';
$db_user = getenv('DB_USER') !== false ? getenv('DB_USER') : 'root';
$db_pass = getenv('DB_PASS') !== false ? getenv('DB_PASS') : '';
$db_name = getenv('DB_NAME') !== false ? getenv('DB_NAME') : 'foodpoor';
$db_port = getenv('DB_PORT') !== false ? getenv('DB_PORT') : null;

if ($db_port) {
    $conn = @mysqli_connect($db_host, $db_user, $db_pass, $db_name, (int)$db_port);
} else {
    $conn = @mysqli_connect($db_host, $db_user, $db_pass, $db_name);
}

if (!$conn) {
    error_log('Database connection error: ' . mysqli_connect_error());
    // In production avoid exposing raw DB error to users
    die('Database connection failed.');
}

mysqli_set_charset($conn, 'utf8');
?>