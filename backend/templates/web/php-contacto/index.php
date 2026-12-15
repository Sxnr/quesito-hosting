<?php
// Formulario de contacto: los mensajes se guardan en .mensajes/mensajes.csv
// (las carpetas que empiezan con punto no se sirven por la web).
$enviado = false;
$error = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $nombre  = trim($_POST['nombre'] ?? '');
    $correo  = trim($_POST['correo'] ?? '');
    $mensaje = trim($_POST['mensaje'] ?? '');
    if ($nombre === '' || $mensaje === '' || !filter_var($correo, FILTER_VALIDATE_EMAIL)) {
        $error = 'Revisa tu nombre, correo y mensaje.';
    } else {
        $dir = __DIR__ . '/.mensajes';
        if (!is_dir($dir)) mkdir($dir, 0750);
        $f = fopen($dir . '/mensajes.csv', 'a');
        fputcsv($f, [date('c'), mb_substr($nombre, 0, 100), mb_substr($correo, 0, 200), mb_substr($mensaje, 0, 5000)]);
        fclose($f);
        $enviado = true;
    }
}
function e($s) { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
?>
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Contacto</title>
  <style>
    :root { color-scheme: dark; --fg:#f4f1ec; --muted:#a39b90; --bg:#0f0e0d; --card:#1a1917; --line:#2c2926; --accent:#ffb347; }
    * { box-sizing: border-box; margin: 0; }
    body { min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--fg);
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    form, .ok { width: 100%; max-width: 30rem; padding: 28px; background: var(--card); border: 1px solid var(--line); border-radius: 16px; }
    h1 { font-size: 1.6rem; margin-bottom: 6px; }
    p { color: var(--muted); margin-bottom: 18px; }
    label { display: block; font-size: .9rem; margin: 12px 0 6px; color: var(--muted); }
    input, textarea { width: 100%; padding: 10px 12px; background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px; font: inherit; }
    input:focus, textarea:focus { outline: none; border-color: var(--accent); }
    textarea { min-height: 120px; resize: vertical; }
    button { margin-top: 18px; width: 100%; padding: 12px; border: 0; border-radius: 10px; background: var(--accent); color: #201304; font-weight: 600; font: inherit; cursor: pointer; }
    .err { color: #ff7b72; margin: 10px 0 0; }
  </style>
</head>
<body>
<?php if ($enviado): ?>
  <div class="ok"><h1>¡Gracias, <?= e($nombre) ?>!</h1><p>Recibimos tu mensaje y te responderemos pronto.</p></div>
<?php else: ?>
  <form method="post">
    <h1>Contacto</h1>
    <p>Déjanos tu mensaje y te respondemos.</p>
    <label for="nombre">Nombre</label>
    <input id="nombre" name="nombre" required maxlength="100" value="<?= e($_POST['nombre'] ?? '') ?>">
    <label for="correo">Correo</label>
    <input id="correo" name="correo" type="email" required maxlength="200" value="<?= e($_POST['correo'] ?? '') ?>">
    <label for="mensaje">Mensaje</label>
    <textarea id="mensaje" name="mensaje" required maxlength="5000"><?= e($_POST['mensaje'] ?? '') ?></textarea>
    <?php if ($error): ?><p class="err"><?= e($error) ?></p><?php endif; ?>
    <button type="submit">Enviar</button>
  </form>
<?php endif; ?>
</body>
</html>
