from jarvis.tools_engine import ToolRegistry, ToolResult

def test_tool_registry_execution() -> None:
    reg = ToolRegistry()

    # 1. System status tool
    res = reg.execute("system_status")
    assert res.success
    assert "Windows" in res.output or "RAM" in res.output

    # 2. Unknown tool
    res_unknown = reg.execute("non_existent_tool")
    assert not res_unknown.success
    assert res_unknown.error == "NOT_FOUND"

    # 3. File search invalid query
    res_search = reg.execute("search_file", filename="")
    assert not res_search.success


def test_open_gmail_uses_default_browser(monkeypatch) -> None:
    import webbrowser
    from jarvis.tools_engine import ToolRegistry

    calls = []
    monkeypatch.setattr(webbrowser, "open", lambda url, new=0: calls.append((url, new)) or True)
    result = ToolRegistry().execute("open_app", target="gmail")

    assert result.success
    assert result.data["url"] == "https://mail.google.com/"
    assert calls == [("https://mail.google.com/", 2)]
