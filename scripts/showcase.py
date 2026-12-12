"""Use the current teacher templates without the live session or exam runner."""
import re


def build_showcase(site):
    root = site / "demo"
    host = re.search(r'url:\s*"(https://[a-z0-9]+\.supabase\.co)"',
                     (site / "account/config.js").read_text(encoding="utf-8")).group(1)
    for role, folder in (("login", ""), ("account", "account"), ("teacher", "java-exam/teacher")):
        dest = root / folder / "index.html"
        prefix = "../" * len(dest.parent.relative_to(site).parts)
        assets = "../" * len(dest.parent.relative_to(root).parts)
        source = (dest if not folder else site / folder / "index.html").read_text(encoding="utf-8")
        # Only the Auth endpoint is available. The showcase cannot call database
        # RPCs, the production exam function or the textbook feedback service.
        policy = ("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                  f"connect-src 'self' {host}/auth/v1/; form-action 'none'; base-uri 'none'; object-src 'none'")
        meta = f'<meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="{policy}">'
        source = source.replace("<head>", "<head>\n" + meta, 1)
        if folder:
            title = "Кабинет преподавателя" if role == "account" else "Пульт экзамена"
            source = re.sub(r"<title>.*?</title>", f"<title>{title} в демоверсии учебника</title>", source)
            source = source.replace('href="account.css"', 'href="../../account/account.css"')
            source = source.replace('href="exam.css"', 'href="../../../java-exam/teacher/exam.css"')
            home_link = ""
            if role == "account":
                # The desktop site shell normally replaces this two-link placeholder.
                source = re.sub(r"<header>.*?</header>", "", source, count=1, flags=re.DOTALL)
                home_link = '<a href="../../" target="_blank" rel="noopener">Открыть учебник ↗</a>'
                source = re.sub(r'(<a\b[^>]*?\s)href="\.\./(?!java-exam/teacher/)',
                                r'\1target="_blank" rel="noopener" href="../../', source)
                source = source.replace('Укажи группу и начало. В назначенное время проверь допуск и нажми «Начать экзамен» в пульте.',
                                        'КСП 242 уже сдала работы. В КСП 243 идёт экзамен. Для КСП 245 можно настроить допуск и запустить экзамен.')
            source = source.split('<script src=', 1)[0].rstrip()
            if "</main>" not in source:
                raise ValueError(f"Unrecognized showcase template: {folder}")
            banner = ('<aside class="showcase-note"><div><strong>Демоверсия</strong> '
                      'Все данные вымышлены. Изменения видны только в этой вкладке.</div>'
                      f'{home_link}'
                      '<button type="button" id="reset-showcase">Сбросить пример</button></aside>')
            source = re.sub(r'(<body[^>]*>)', lambda m: m[1]+banner, source, count=1)
            source += '\n</body></html>'
        source = source.replace('</head>', f'<link rel="stylesheet" href="{assets}showcase.css">\n</head>')
        scripts = (f'<script src="{prefix}account/supabase.js"></script>\n'
                   f'<script src="{prefix}account/config.js"></script>\n'
                   f'<script src="{assets}showcase.js" data-page="{role}"></script>')
        source = source.replace("</body>", scripts + "\n</body>")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(source, encoding="utf-8", newline="\n")
