using System;
using System.IO;
using System.Security;
using System.Windows;
using DayTrace.Windows;

namespace DayTrace.Desktop;

public partial class MainWindow
{
    private static string ChromeHostPath => Path.Combine(AppContext.BaseDirectory, "browser-host", "DayTrace.BrowserHost.exe");

    private void RestoreChrome()
    {
        try
        {
            ChromeExtensionId.Text = ChromeRegistration.Restore(ChromeHostPath, userDirectory!) ?? "";
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or SecurityException)
        {
            ShowNotice("Не удалось восстановить подключение Chrome. Проверьте раздел «Вкладки Chrome» в настройках.");
        }
    }

    private void ConnectChrome(object sender, RoutedEventArgs e)
    {
        if (userDirectory is null) return;
        var id = ChromeExtensionId.Text.Trim();
        if (!ChromeRegistration.IsValidId(id))
        {
            ShowNotice("Скопируйте ID расширения DayTrace со страницы chrome://extensions.");
            return;
        }

        var host = ChromeHostPath;
        if (!File.Exists(host))
        {
            ShowNotice("Для подключения Chrome запустите DayTrace из полной переносимой сборки.");
            return;
        }

        try
        {
            ChromeRegistration.Register(id, host, userDirectory);
            ShowNotice("Chrome настроен. Откройте меню расширения DayTrace и при необходимости нажмите «Переподключить».");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or SecurityException)
        {
            ShowNotice("Не удалось сохранить подключение Chrome для текущего пользователя.");
        }
    }

    private void DisconnectChrome(object sender, RoutedEventArgs e)
    {
        if (userDirectory is null) return;
        try
        {
            ChromeRegistration.Unregister(userDirectory);
            browser?.DisconnectClients();
            ChromeExtensionId.Clear();
            ShowNotice("Связь с расширением удалена. При желании удалите и само расширение в Chrome.");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or SecurityException)
        {
            ShowNotice("Не удалось отключить Chrome.");
        }
    }
}
